/**
 * Sajikan build Vite (`apps/web/dist`) dari sidecar Nest — fondasi server-only browser (#67).
 * Port sama dengan API (8787) agar same-origin + satu aturan firewall.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { logEvent } from "./system/logger";

type ExpressLike = {
  use: (
    fn: (
      req: {
        method?: string;
        path?: string;
        headers?: Record<string, string | string[] | undefined>;
      },
      res: {
        setHeader: (k: string, v: string) => void;
        sendFile: (path: string, cb?: (err?: Error | null) => void) => void;
        send?: (body: string) => void;
        end?: (body?: string) => void;
        statusCode?: number;
      },
      next: (err?: unknown) => void,
    ) => void,
  ) => void;
};

/**
 * #79: penanda runtime yang disuntikkan master ke `index.html`. Klien browser
 * memakai penanda ini (bukan daftar domain) untuk tahu bahwa UI disajikan oleh
 * master → mode server-only, API same-origin. Deployment web lain (Vercel/GAS)
 * tidak punya penanda ini sehingga perilakunya tidak berubah.
 */
export const RUNTIME_MARKER_META = '<meta name="kit-runtime" content="server-only">';

/** Sisipkan penanda tepat setelah `<head>` (idempoten). Tanpa `<head>` → di depan. */
export function injectRuntimeMarker(html: string): string {
  if (html.includes('name="kit-runtime"')) return html;
  const match = /<head(\s[^>]*)?>/i.exec(html);
  if (!match) return `${RUNTIME_MARKER_META}${html}`;
  const at = match.index + match[0].length;
  return `${html.slice(0, at)}${RUNTIME_MARKER_META}${html.slice(at)}`;
}

let indexCache: { file: string; mtimeMs: number; size: number; html: string } | null = null;

/** index.html + penanda, di-cache per mtime/size (build baru → dibaca ulang). */
export function readIndexWithMarker(indexHtml: string): string {
  const st = statSync(indexHtml);
  if (indexCache && indexCache.file === indexHtml && indexCache.mtimeMs === st.mtimeMs && indexCache.size === st.size) {
    return indexCache.html;
  }
  const html = injectRuntimeMarker(readFileSync(indexHtml, "utf8"));
  indexCache = { file: indexHtml, mtimeMs: st.mtimeMs, size: st.size, html };
  return html;
}

type IndexRes = {
  setHeader: (k: string, v: string) => void;
  sendFile: (path: string, cb?: (err?: Error | null) => void) => void;
  send?: (body: string) => void;
  end?: (body?: string) => void;
  statusCode?: number;
};

function sendIndex(res: IndexRes, indexHtml: string, method: string | undefined, next: (err?: unknown) => void): void {
  res.setHeader("Content-Security-Policy", BROWSER_UI_CSP);
  res.setHeader("Cache-Control", "no-cache");
  let html: string;
  try {
    html = readIndexWithMarker(indexHtml);
  } catch {
    next();
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (method === "HEAD") {
    res.setHeader("Content-Length", String(Buffer.byteLength(html)));
    res.end?.();
    return;
  }
  if (res.send) res.send(html);
  else res.end?.(html);
}

/** Prefiks rute API Nest — jangan diganti index.html SPA. */
export const API_PATH_PREFIXES = [
  "/health",
  "/capabilities",
  "/collections",
  "/pos",
  "/sync",
  "/devices",
  "/auth",
  "/admin",
  "/public",
  "/system",
] as const;

/** CSP ketat untuk HTML UI yang disajikan ke browser LAN (bukan Tauri WebView). */
export const BROWSER_UI_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "form-action 'self'",
].join("; ");

export function isApiPath(pathname: string): boolean {
  const path = pathname.split("?")[0] || "/";
  if (path === "/") return false;
  return API_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * Urutan pencarian dist UI:
 * 1. `KIT_WEB_DIST` (eksplisit)
 * 2. `../web` di samping `main.js` (bundle Tauri: resources/api + resources/web)
 * 3. `./public` di samping entry
 * 4. Monorepo dev: `apps/web/dist` relatif dari `backends/api/dist`
 */
export function resolveWebDistRoot(entryDir = __dirname): string | null {
  const fromEnv = (process.env.KIT_WEB_DIST ?? "").trim();
  if (fromEnv) {
    const abs = resolve(fromEnv);
    if (existsSync(join(abs, "index.html"))) return abs;
    logEvent("warn", "web.dist_missing", { detail: `KIT_WEB_DIST tidak valid: ${abs}` });
  }

  const candidates = [
    join(entryDir, "..", "web"),
    join(entryDir, "public"),
    join(entryDir, "..", "..", "..", "apps", "web", "dist"),
    join(entryDir, "..", "..", "apps", "web", "dist"),
  ];
  for (const dir of candidates) {
    const abs = resolve(dir);
    if (existsSync(join(abs, "index.html"))) return abs;
  }
  return null;
}

export function mountWebStatic(
  app: NestExpressApplication,
  webRoot: string,
): void {
  // #79: `/index.html` eksplisit juga mendapat penanda runtime (bukan file mentah).
  const indexHtml = join(webRoot, "index.html");
  const expressApp = app.getHttpAdapter().getInstance() as ExpressLike;
  expressApp.use((req, res, next) => {
    if ((req.method === "GET" || req.method === "HEAD") && String(req.path || "").toLowerCase() === "/index.html") {
      sendIndex(res, indexHtml, req.method, next);
      return;
    }
    next();
  });
  app.useStaticAssets(webRoot, {
    index: false,
    fallthrough: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) {
        res.setHeader("Content-Security-Policy", BROWSER_UI_CSP);
        res.setHeader("Cache-Control", "no-cache");
      } else if (filePath.includes(`${join("assets")}`) || /assets[\\/]/.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      }
    },
  });
}

/**
 * Fallback SPA — dipasang **sebelum** `listen`/`init`, di depan router Nest.
 * GET non-API (dan bukan aset bertitik) → `index.html`; path API di-`next()`.
 */
export function mountSpaFallback(
  app: NestExpressApplication,
  webRoot: string,
): void {
  const indexHtml = join(webRoot, "index.html");
  const expressApp = app.getHttpAdapter().getInstance() as ExpressLike;

  expressApp.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    const path = String(req.path || "/");
    // `/pos` persis = halaman kasir SPA bila peramban meminta HTML; `/pos/...` tetap API.
    const isPosPage =
      (path === "/pos" || path === "/pos/") &&
      String(req.headers?.accept ?? "").includes("text/html");
    if (!isPosPage && isApiPath(path)) {
      next();
      return;
    }
    // Aset yang hilang (punya ekstensi) → 404 Nest/express, jangan SPA.
    const last = path.split("/").pop() ?? "";
    if (last.includes(".") && !last.endsWith(".html")) {
      next();
      return;
    }
    sendIndex(res, indexHtml, req.method, next);
  });
}

export function logWebStaticMount(webRoot: string | null): void {
  if (webRoot) {
    logEvent("info", "web.static_mounted", {
      detail: `UI ERP di ${webRoot} (relatif entry ${dirname(webRoot)})`,
    });
    // eslint-disable-next-line no-console
    console.log(`@starter/api serving ERP UI from ${webRoot}`);
  } else {
    logEvent("info", "web.static_skipped", {
      detail: "dist UI tidak ditemukan — set KIT_WEB_DIST atau package resources/web",
    });
  }
}
