import "reflect-metadata";
import { createServer, type Server } from "node:http";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";
import { registerShutdown, requestShutdown, startParentWatchdog } from "./lifecycle";
import {
  createRemoteCompressionMiddleware,
  createRemoteRateLimitMiddleware,
  createRemoteSecurityHeadersMiddleware,
} from "./net/remote-hardening";
import { createRemoteIngressMiddleware, remoteIngressConfig } from "./net/request-origin";
import { logEvent } from "./system/logger";
import { promoteFromEnvIfRequested } from "./system/promote";
import {
  logWebStaticMount,
  mountSpaFallback,
  mountWebStatic,
  resolveWebDistRoot,
} from "./web-static";

/** Default Express ~100kb; batch GRN/PO dengan banyak baris mudah 413. LAN toko → 25mb aman. */
const BODY_LIMIT = process.env.KIT_HTTP_BODY_LIMIT?.trim() || "25mb";

/** Origin WebView Tauri + Vite / loopback LAN untuk preflight browser. */
function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin === "tauri://localhost" || origin === "http://tauri.localhost") {
    return true;
  }
  if (origin === "https://tauri.localhost") return true;
  try {
    const url = new URL(origin);
    const host = url.hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") {
      return true;
    }
    // LAN pribadi (slave di jaringan toko → master)
    if (
      /^10\.\d+\.\d+\.\d+$/.test(host) ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

async function bootstrap() {
  // #116: promosi replika harus selesai SEBELUM database dibuka oleh modul Nest.
  const promoted = await promoteFromEnvIfRequested();
  if (promoted && !promoted.ok) {
    // Jangan lanjut: tanpa DB hasil promosi, Nest akan membuat database kosong dan kasir melihat toko kosong.
    console.error(`Promosi replika gagal: ${promoted.reason}`);
    process.exit(78);
  }
  // Matikan bodyParser bawaan lalu pasang ulang dengan limit lebih besar (hindari HTTP 413).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  // #77: middleware PALING AWAL — tandai listener tunnel (remote) & tolak rute lokal
  // sebelum CORS, static, body parser, maupun router Nest.
  const remoteIngress = remoteIngressConfig();
  app.use(createRemoteIngressMiddleware(remoteIngress));
  // #78: hanya untuk request tunnel — rate limit per IP asli, security headers, kompresi.
  app.use(createRemoteRateLimitMiddleware());
  app.use(createRemoteSecurityHeadersMiddleware());
  app.use(createRemoteCompressionMiddleware());
  app.useBodyParser("json", { limit: BODY_LIMIT });
  app.useBodyParser("urlencoded", { limit: BODY_LIMIT, extended: true });
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-device-token",
      // E14: sesi pengguna (role) dari PC kasir/slave.
      "x-user-session",
      // Epoch DB setelah restore/import — tanpa ini preflight Tauri memblokir hydrate.
      "x-db-epoch",
      "x-publish-secret",
      // R10: sesi "Cek & Perbaiki Sistem" (didapat dari PIN pemilik).
      "x-system-token",
    ],
    exposedHeaders: ["X-Total-Count", "Content-Disposition", "X-Bundle-Entries"],
  });
  // R10: setiap respons 5xx tercatat di log terstruktur (diagnosis jarak jauh via paket support).
  app.use((req: { method: string; url: string }, res: { statusCode: number; on(e: string, cb: () => void): void }, next: () => void) => {
    const started = Date.now();
    res.on("finish", () => {
      const path = String(req.url).split("?")[0];
      const ms = Date.now() - started;
      if (res.statusCode === 413) {
        logEvent("warn", "http.413", { method: req.method, path, status: 413, ms });
      } else if (res.statusCode >= 500) {
        logEvent("error", "http.5xx", { method: req.method, path, status: res.statusCode, ms });
      }
    });
    next();
  });
  // #67: sajikan UI Vite di port yang sama (LAN browser → master).
  // Static + SPA dipasang SEBELUM listen/init agar berjalan di depan router Nest
  // (Nest menutup 404 tanpa next() — fallback di belakang router tidak pernah jalan).
  // Gagal mount UI tidak boleh menggagalkan API master (POS/sync tetap jalan).
  let webRoot: string | null = null;
  try {
    webRoot = resolveWebDistRoot();
    if (webRoot) {
      mountWebStatic(app, webRoot);
      mountSpaFallback(app, webRoot);
    }
  } catch (error) {
    webRoot = null;
    logEvent("error", "web.static_mount_failed", {
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  logWebStaticMount(webRoot);

  let remoteServer: Server | null = null;
  registerShutdown(async () => {
    if (remoteServer) {
      const server = remoteServer;
      remoteServer = null;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await app.close();
  });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => requestShutdown(signal));
  }
  const port = Number(process.env.PORT ?? 8787);
  await app.listen(port);
  if (remoteIngress.enabled) {
    // #77: listener khusus tunnel (frpc → 127.0.0.1 saja). Gagal di sini tidak boleh
    // menjatuhkan API LAN.
    const server = createServer(app.getHttpAdapter().getInstance());
    server.on("error", (error: NodeJS.ErrnoException) => {
      logEvent("error", "server.remote_ingress_failed", { detail: `${error.code ?? ""} ${error.message}`.trim() });
      if (remoteServer === server) remoteServer = null;
    });
    server.listen(remoteIngress.port, "127.0.0.1", () => {
      logEvent("info", "server.remote_ingress_listening", { detail: `127.0.0.1:${remoteIngress.port}` });
    });
    remoteServer = server;
  }
  startParentWatchdog();
  // eslint-disable-next-line no-console
  console.log(`@starter/api listening on :${port}`);
}

process.on("uncaughtException", (error) => {
  logEvent("error", "process.uncaught", { detail: error instanceof Error ? `${error.message}\n${error.stack ?? ""}`.slice(0, 2000) : String(error) });
});
process.on("unhandledRejection", (reason) => {
  logEvent("error", "process.unhandled_rejection", { detail: reason instanceof Error ? reason.message : String(reason) });
});

function isAddrInUse(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "EADDRINUSE") return true;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? "");
  return message.includes("EADDRINUSE");
}

void bootstrap().catch((error) => {
  // Proses yang kalah lomba port keluar diam: sidecar yang sudah listen tetap melayani.
  if (isAddrInUse(error)) {
    logEvent("info", "server.bootstrap_skipped", { detail: "port sudah dipakai sidecar lain" });
    process.exitCode = 0;
    return;
  }
  logEvent("error", "server.bootstrap_failed", { detail: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
