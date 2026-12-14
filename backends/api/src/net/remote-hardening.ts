/**
 * Hardening akses online (#78) — hanya berlaku untuk request yang masuk lewat
 * listener tunnel (`req.kitRemote`, lihat request-origin.ts). Listener LAN tidak berubah.
 * - Rate limit per IP klien asli (global + ketat untuk endpoint kredensial).
 * - Security headers (HSTS, CSP SPA, frame/nosniff/referrer/permissions).
 * - Kompresi gzip/brotli (bottleneck = upload toko).
 */
import compression from "compression";
import { BROWSER_UI_CSP } from "../web-static";
import { normalizePolicyPath, type OriginRequest } from "./request-origin";

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export type RemoteRateConfig = { globalPerMin: number; authPerMin: number; windowMs: number };

export function remoteRateConfig(env: NodeJS.ProcessEnv = process.env): RemoteRateConfig {
  return {
    globalPerMin: positiveInt(env.KIT_REMOTE_RATE_GLOBAL_PER_MIN, 600),
    authPerMin: positiveInt(env.KIT_REMOTE_RATE_AUTH_PER_MIN, 10),
    windowMs: positiveInt(env.KIT_REMOTE_RATE_WINDOW_MS, 60_000),
  };
}

/** Endpoint kredensial (kata sandi, PIN, kode klaim) — limit ketat per IP. */
export const REMOTE_CREDENTIAL_PATHS = new Set([
  "/auth/verify",
  "/devices/pair-browser",
  "/devices/browser-session",
  "/pos/pins/verify",
  "/pos/approvals/verify",
  "/system/auth",
]);

export function isCredentialPath(rawUrl: string): boolean {
  const path = normalizePolicyPath(rawUrl);
  return path !== null && REMOTE_CREDENTIAL_PATHS.has(path);
}

/** Fixed-window counter per kunci, memori terbatas. */
export class WindowLimiter {
  private readonly buckets = new Map<string, { start: number; count: number }>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 20_000,
  ) {}

  hit(key: string, now = Date.now()): { ok: boolean; retryAfterSec: number } {
    let bucket = this.buckets.get(key);
    if (!bucket || now - bucket.start >= this.windowMs) {
      if (!bucket && this.buckets.size >= this.maxKeys) this.prune(now);
      bucket = { start: now, count: 0 };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > this.limit) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((bucket.start + this.windowMs - now) / 1000)) };
    }
    return { ok: true, retryAfterSec: 0 };
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.start >= this.windowMs) this.buckets.delete(key);
    }
    // Masih penuh (serangan banyak IP) → buang yang tertua agar memori tetap terbatas.
    if (this.buckets.size >= this.maxKeys) {
      const drop = Math.ceil(this.maxKeys / 10);
      let i = 0;
      for (const key of this.buckets.keys()) {
        if (i++ >= drop) break;
        this.buckets.delete(key);
      }
    }
  }
}

type Res = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

export const REMOTE_RATE_MESSAGE = "Terlalu banyak permintaan dari alamat ini — coba lagi sebentar";

export function createRemoteRateLimitMiddleware(config: RemoteRateConfig = remoteRateConfig()) {
  const global = new WindowLimiter(config.globalPerMin, config.windowMs);
  const credential = new WindowLimiter(config.authPerMin, config.windowMs);
  return (req: OriginRequest, res: Res, next: () => void): void => {
    if (req.kitRemote !== true) return next();
    const ip = req.kitClientIp || "tunnel-unknown";
    const url = String(req.originalUrl ?? req.url ?? "/");
    const checks = [global.hit(ip)];
    if (String(req.method ?? "").toUpperCase() !== "OPTIONS" && isCredentialPath(url)) checks.push(credential.hit(ip));
    const blocked = checks.find((c) => !c.ok);
    if (blocked) {
      res.statusCode = 429;
      res.setHeader("retry-after", String(blocked.retryAfterSec));
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ statusCode: 429, message: REMOTE_RATE_MESSAGE }));
      return;
    }
    next();
  };
}

/** CSP sama dengan UI browser LAN (#67) — satu sumber kebenaran di web-static.ts. */
export const REMOTE_CSP = BROWSER_UI_CSP;

export const REMOTE_SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "max-age=31536000",
  "content-security-policy": REMOTE_CSP,
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "permissions-policy": "camera=(self), microphone=(), geolocation=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
};

export function createRemoteSecurityHeadersMiddleware() {
  return (req: OriginRequest, res: { setHeader(name: string, value: string): void; removeHeader?(name: string): void }, next: () => void): void => {
    if (req.kitRemote === true) {
      for (const [name, value] of Object.entries(REMOTE_SECURITY_HEADERS)) res.setHeader(name, value);
      res.removeHeader?.("x-powered-by");
    }
    next();
  };
}

/** Kompresi hanya untuk request tunnel (LAN tetap seperti sebelumnya). */
export function createRemoteCompressionMiddleware() {
  const compress = compression({ threshold: 1024 });
  return (req: OriginRequest, res: unknown, next: (err?: unknown) => void): void => {
    if (req.kitRemote !== true) return next();
    (compress as unknown as (a: unknown, b: unknown, c: (err?: unknown) => void) => void)(req, res, next);
  };
}
