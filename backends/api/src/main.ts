import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { registerShutdown, requestShutdown, startParentWatchdog } from "./lifecycle";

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
  const app = await NestFactory.create(AppModule);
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
      "x-publish-secret",
    ],
    exposedHeaders: ["X-Total-Count"],
  });
  registerShutdown(() => app.close());
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    process.on(signal, () => requestShutdown(signal));
  }
  const port = Number(process.env.PORT ?? 8787);
  await app.listen(port);
  startParentWatchdog();
  // eslint-disable-next-line no-console
  console.log(`@starter/api listening on :${port}`);
}

void bootstrap();
