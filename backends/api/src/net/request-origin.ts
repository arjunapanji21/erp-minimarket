/**
 * Asal request (#77): listener LAN (0.0.0.0:8787) vs listener khusus tunnel
 * (`127.0.0.1:KIT_REMOTE_PORT`, default 8790) untuk akses online lewat frp.
 *
 * Aturan keamanan:
 * - Request yang masuk lewat listener tunnel SELALU `remote`, tidak pernah dianggap
 *   loopback / PC master, walaupun socket-nya dari 127.0.0.1 (frpc).
 * - `X-Forwarded-For` HANYA dibaca di listener tunnel (dipasang Traefik → frps);
 *   di listener LAN header itu diabaikan sehingga tidak bisa dipakai memalsukan IP.
 * - Rute lokal/darurat/admin/migrasi/pairing master ditolak untuk request remote.
 */
import { isIP } from "node:net";

export const DEFAULT_REMOTE_PORT = 8790;
/** Proxy tepercaya yang menambah entri XFF: Traefik lalu frps (diverifikasi di spike #76). */
export const DEFAULT_REMOTE_XFF_HOPS = 2;
export const REMOTE_UNKNOWN_IP = "tunnel-unknown";

export type RemoteIngressConfig = { enabled: boolean; port: number; xffHops: number };

export type OriginRequest = {
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string; localPort?: number };
  ip?: string;
  method?: string;
  url?: string;
  originalUrl?: string;
  kitRemote?: boolean;
  kitClientIp?: string;
};

export type RequestOrigin = { remote: boolean; clientIp: string; loopback: boolean };

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function remoteIngressConfig(env: NodeJS.ProcessEnv = process.env): RemoteIngressConfig {
  const flag = String(env.KIT_REMOTE_INGRESS ?? "").trim().toLowerCase();
  const port = positiveInt(env.KIT_REMOTE_PORT, DEFAULT_REMOTE_PORT);
  return {
    enabled: flag === "1" || flag === "true",
    port: port <= 65535 ? port : DEFAULT_REMOTE_PORT,
    xffHops: positiveInt(env.KIT_REMOTE_XFF_HOPS, DEFAULT_REMOTE_XFF_HOPS),
  };
}

/** String IP tanpa prefiks IPv4-mapped / port / bracket. */
export function normalizeIp(raw: string | undefined | null): string | null {
  let value = String(raw ?? "").trim();
  if (!value) return null;
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end < 0) return null;
    value = value.slice(1, end);
  } else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(value)) {
    value = value.slice(0, value.lastIndexOf(":"));
  }
  if (value.toLowerCase().startsWith("::ffff:") && isIP(value.slice(7)) === 4) value = value.slice(7);
  return isIP(value) ? value.toLowerCase() : null;
}

export function isLoopbackIp(address: string | undefined | null): boolean {
  const a = String(address ?? "").trim().toLowerCase();
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1" || a.startsWith("127.");
}

/**
 * IP klien asli dari `X-Forwarded-For`: entri ke-`hops` dari kanan (proxy tepercaya
 * menambah entri di kanan; entri kiri bisa dipalsukan klien). Daftar lebih pendek
 * dari `hops` → entri pertama. Tidak valid → null.
 */
export function parseForwardedClientIp(xff: string | string[] | undefined, hops: number): string | null {
  const joined = Array.isArray(xff) ? xff.join(",") : String(xff ?? "");
  const list = joined
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) return null;
  const safeHops = Number.isInteger(hops) && hops > 0 ? hops : DEFAULT_REMOTE_XFF_HOPS;
  const index = list.length - safeHops;
  return normalizeIp(list[index >= 0 ? index : 0]);
}

function headerOf(req: OriginRequest, name: string): string | string[] | undefined {
  return req.headers?.[name];
}

function computeOrigin(req: OriginRequest, config: RemoteIngressConfig): RequestOrigin {
  const socketAddress = String(req.socket?.remoteAddress ?? req.ip ?? "");
  const remote = config.enabled && req.socket?.localPort === config.port;
  if (remote) {
    const clientIp = parseForwardedClientIp(headerOf(req, "x-forwarded-for"), config.xffHops) ?? REMOTE_UNKNOWN_IP;
    return { remote: true, clientIp, loopback: false };
  }
  return { remote: false, clientIp: socketAddress, loopback: isLoopbackIp(socketAddress) };
}

/** Tandai request (dipasang paling awal di main.ts). */
export function markRequestOrigin(req: OriginRequest, config: RemoteIngressConfig = remoteIngressConfig()): RequestOrigin {
  const origin = computeOrigin(req, config);
  req.kitRemote = origin.remote;
  req.kitClientIp = origin.clientIp;
  return origin;
}

/**
 * Asal request. Bila middleware belum jalan, dihitung ulang (fail-closed: port tunnel
 * selalu remote). Bila sudah ditandai remote, tidak pernah loopback.
 */
export function requestOrigin(req: OriginRequest, config: RemoteIngressConfig = remoteIngressConfig()): RequestOrigin {
  const fresh = computeOrigin(req, config);
  if (fresh.remote || req.kitRemote === true) {
    return {
      remote: true,
      clientIp: req.kitRemote === true && req.kitClientIp ? req.kitClientIp : fresh.remote ? fresh.clientIp : REMOTE_UNKNOWN_IP,
      loopback: false,
    };
  }
  return fresh;
}

/** True hanya untuk request langsung dari PC master (loopback di listener LAN). */
export function isLocalMasterRequest(req: OriginRequest): boolean {
  return requestOrigin(req).loopback;
}

export function isRemoteRequest(req: OriginRequest): boolean {
  return requestOrigin(req).remote;
}

/** Normalisasi path untuk pencocokan kebijakan (Express case-insensitive). null = path aneh → tolak. */
export function normalizePolicyPath(rawUrl: string): string | null {
  let path = String(rawUrl ?? "");
  const q = path.search(/[?#]/);
  if (q >= 0) path = path.slice(0, q);
  try {
    // Dekode berulang (maks 3x) agar `%2561dmin` tidak lolos.
    for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(path); i += 1) path = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (path.includes("\0")) return null;
  path = path.replace(/\\/g, "/");
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      out.pop();
      continue;
    }
    out.push(segment.toLowerCase());
  }
  return `/${out.join("/")}`;
}

const DENY_PREFIXES = [
  "/admin",
  "/system/emergency",
  "/system/migration",
  "/migration",
  "/system/factory-reset",
  "/system/replica",
  // Cloud replica feed (contains password/PIN hashes): master PC only.
  "/system/replica-log",
  // Analisa anomali keuangan: hanya dari PC master / LAN, tidak lewat tunnel online.
  "/system/finance-anomalies",
  // Paket support (log, diagnostik, snapshot keuangan): hanya dari PC master / LAN.
  "/system/support-bundle",
  // Restore non-darurat (POST /system/restore) sengaja TIDAK diblokir: owner boleh dari tunnel.
  // Jalur darurat tetap diblokir lewat prefix /system/emergency di atas.
  "/public/publish",
];

function underPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Alasan penolakan untuk request remote, atau null bila boleh. */
export function remoteDenyReason(method: string | undefined, rawUrl: string): string | null {
  const path = normalizePolicyPath(rawUrl);
  if (path === null) return "path tidak valid";
  for (const prefix of DENY_PREFIXES) {
    if (underPrefix(path, prefix)) return `rute lokal ${prefix}`;
  }
  // Pairing EXE/master (kode master atau kode slave) hanya di LAN. Browser tidak perlu pairing: cukup login.
  if (path === "/devices/pair" && String(method ?? "").toUpperCase() !== "GET") return "pairing perangkat EXE";
  return null;
}

type MiddlewareRes = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

export const REMOTE_DENIED_MESSAGE = "Tidak tersedia lewat akses online";

/** Middleware Express: tandai asal + tolak rute lokal untuk request remote. */
export function createRemoteIngressMiddleware(config: RemoteIngressConfig = remoteIngressConfig()) {
  return (req: OriginRequest, res: MiddlewareRes, next: () => void): void => {
    const origin = markRequestOrigin(req, config);
    if (origin.remote) {
      const reason = remoteDenyReason(req.method, String(req.originalUrl ?? req.url ?? "/"));
      if (reason) {
        res.statusCode = 403;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ statusCode: 403, message: REMOTE_DENIED_MESSAGE }));
        return;
      }
    }
    next();
  };
}
