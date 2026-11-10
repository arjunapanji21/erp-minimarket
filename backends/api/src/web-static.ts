/**
 * Sajikan build Vite (`apps/web/dist`) dari sidecar Nest — fondasi server-only browser (#67).
 * Port sama dengan API (8787) agar same-origin + satu aturan firewall.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { logEvent } from "./system/logger";

type ExpressLike = {
  use: (
    fn: (
      req: { method?: string; path?: string },
      res: {
        setHeader: (k: string, v: string) => void;
        sendFile: (path: string, cb?: (err?: Error | null) => void) => void;
      },
      next: (err?: unknown) => void,
    ) => void,
  ) => void;
};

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
    if (isApiPath(path)) {
      next();
      return;
    }
    // Aset yang hilang (punya ekstensi) → 404 Nest/express, jangan SPA.
    const last = path.split("/").pop() ?? "";
    if (last.includes(".") && !last.endsWith(".html")) {
      next();
      return;
    }
    res.setHeader("Content-Security-Policy", BROWSER_UI_CSP);
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexHtml, (err) => {
      if (err) next();
    });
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
