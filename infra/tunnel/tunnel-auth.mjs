#!/usr/bin/env node
// tunnel-auth — plugin frps + endpoint aktivasi + CLI admin (#80 + #81, epic #75).
// Satu file, TANPA dependency (node:22-alpine). Sumber kebenaran; docker-compose.yml di-generate
// dari file ini lewat `node build-compose.mjs` (jangan edit bagian inline compose manual).
//
//   node tunnel-auth.mjs serve                 plugin frps :9000 + /activate :9001 + admin API :9002
//                                              (admin API hanya aktif bila TUNNEL_ADMIN_TOKEN >= 32 karakter)
//   node tunnel-auth.mjs add <id> [--subdomain <sub>]
//   node tunnel-auth.mjs list | enable|disable|remove|rotate|reset-hwid <id>
//
// Registry (clients.json) hanya berisi HASH token & kode aktivasi. Rahasia plaintext hanya
// tampil sekali: kode aktivasi di CLI `add`/`rotate`/`reset-hwid`, token di respons /activate.
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

/* ── Konstanta ─────────────────────────────────────────────────── */

export const ID_RE = /^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/; // 3–32, tanpa '-' di tepi (aman untuk DNS)
export const ACTIVATION_TTL_MS = 24 * 60 * 60 * 1000;
export const BASE_RESERVED = [
  "www", "api", "tunnel", "admin", "s3", "simokas-api", "mail", "smtp", "imap", "pop", "ftp", "ns", "ns1", "ns2",
  "dokploy", "traefik", "panel", "dashboard", "app", "erp", "cdn", "static", "assets", "git", "vpn", "root",
  "status", "docs", "dev", "staging", "test", "localhost", "webmail", "autodiscover",
];
const PROXY_NAME = "erp";
const MAX_BODY = 8 * 1024;

/* ── Util ──────────────────────────────────────────────────────── */

export const sha256 = (text) => createHash("sha256").update(String(text)).digest("hex");

/** Perbandingan hash hex constant-time (panjang beda → false tanpa bocor lewat waktu isi). */
export function safeEqualHex(a, b) {
  const x = createHash("sha256").update(String(a)).digest();
  const y = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(x, y) && String(a).length === String(b).length;
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Kode aktivasi 16 karakter base32 (80 bit) berformat XXXX-XXXX-XXXX-XXXX. */
export function newActivationCode() {
  const bytes = randomBytes(16);
  let out = "";
  for (let i = 0; i < 16; i += 1) out += B32[bytes[i] & 31];
  return out.replace(/(.{4})(?=.)/g, "$1-");
}
export const normalizeCode = (code) => String(code ?? "").toUpperCase().replace(/[^A-Z2-7]/g, "");
const codeHash = (code) => sha256(`activation:${normalizeCode(code)}`);
const newToken = () => randomBytes(32).toString("base64url");

export function reservedSet(extra = "") {
  return new Set([...BASE_RESERVED, ...String(extra).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)]);
}

export function validateName(name, reserved, label) {
  if (typeof name !== "string" || !ID_RE.test(name)) {
    throw new Error(`${label} tidak valid (a-z, 0-9, '-', 3–32 karakter, tidak diawali/diakhiri '-')`);
  }
  if (reserved.has(name)) throw new Error(`${label} "${name}" ada di daftar cadangan — pilih nama lain`);
}

/* ── Registry (file JSON, tulis atomik + lock) ─────────────────── */

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function createStore(file) {
  let cache = { mtimeMs: -1, size: -1, checkedAt: 0, data: { version: 1, clients: [] } };

  function read({ fresh = false } = {}) {
    const now = Date.now();
    if (!fresh && cache.checkedAt && now - cache.checkedAt < 1500) return cache.data;
    if (!existsSync(file)) {
      cache = { mtimeMs: -1, size: -1, checkedAt: now, data: { version: 1, clients: [] } };
      return cache.data;
    }
    const st = statSync(file);
    if (st.mtimeMs !== cache.mtimeMs || st.size !== cache.size) {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (!parsed || !Array.isArray(parsed.clients)) throw new Error("clients.json rusak (clients bukan array)");
      cache = { mtimeMs: st.mtimeMs, size: st.size, checkedAt: now, data: parsed };
    } else {
      cache.checkedAt = now;
    }
    return cache.data;
  }

  function writeAtomic(data) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    const fd = openSync(tmp, "w", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(data, null, 2)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    cache = { mtimeMs: -1, size: -1, checkedAt: 0, data };
  }

  /** Read-modify-write di bawah lock file (CLI di proses lain + server). */
  function mutate(fn) {
    mkdirSync(dirname(file), { recursive: true });
    const lock = `${file}.lock`;
    let fd = null;
    for (let i = 0; i < 100 && fd === null; i += 1) {
      try {
        fd = openSync(lock, "wx", 0o600);
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        try {
          if (Date.now() - statSync(lock).mtimeMs > 10_000) unlinkSync(lock); // lock basi
        } catch { /* sudah dilepas proses lain */ }
        sleepSync(50);
      }
    }
    if (fd === null) throw new Error("registry sedang dikunci proses lain — coba lagi");
    try {
      const data = structuredClone(read({ fresh: true }));
      const before = JSON.stringify(data);
      const result = fn(data);
      if (JSON.stringify(data) !== before) writeAtomic(data); // percobaan gagal tidak menulis ulang registry
      return result;
    } finally {
      closeSync(fd);
      try { unlinkSync(lock); } catch { /* ignore */ }
    }
  }

  return {
    read,
    mutate,
    find: (id) => read().clients.find((c) => c.id === id) ?? null,
    findFresh: (id) => read({ fresh: true }).clients.find((c) => c.id === id) ?? null,
  };
}

/* ── Operasi admin (dipakai CLI & tes) ─────────────────────────── */

function activationFor(now) {
  const code = newActivationCode();
  return { code, activation: { codeHash: codeHash(code), expiresAt: new Date(now + ACTIVATION_TTL_MS).toISOString(), usedAt: null } };
}

export function addClient(store, { id, subdomain, reservedExtra = "", now = Date.now() }) {
  const reserved = reservedSet(reservedExtra);
  const sub = subdomain ?? id;
  validateName(id, reserved, "id");
  validateName(sub, reserved, "subdomain");
  return store.mutate((data) => {
    if (data.clients.some((c) => c.id === id)) throw new Error(`id "${id}" sudah terdaftar`);
    if (data.clients.some((c) => c.subdomain === sub)) throw new Error(`subdomain "${sub}" sudah dipakai toko lain`);
    const { code, activation } = activationFor(now);
    data.clients.push({
      id, subdomain: sub, tokenHash: null, hwid: null, enabled: true,
      createdAt: new Date(now).toISOString(), lastLoginAt: null, activation,
    });
    return { id, subdomain: sub, code, expiresAt: activation.expiresAt };
  });
}

function mustFind(data, id) {
  const c = data.clients.find((x) => x.id === id);
  if (!c) throw new Error(`id "${id}" tidak ditemukan`);
  return c;
}

export const setEnabled = (store, id, enabled) => store.mutate((d) => { mustFind(d, id).enabled = enabled; return { id, enabled }; });
export const removeClient = (store, id) => store.mutate((d) => { mustFind(d, id); d.clients = d.clients.filter((c) => c.id !== id); return { id }; });

/** Token lama mati seketika; kode aktivasi baru. HWID tetap terikat (PC yang sama). */
export function rotateClient(store, id, now = Date.now()) {
  return store.mutate((d) => {
    const c = mustFind(d, id);
    const { code, activation } = activationFor(now);
    c.tokenHash = null;
    c.activation = activation;
    return { id, code, expiresAt: activation.expiresAt };
  });
}

/** Ganti PC master: lepas ikatan HWID + token, kode aktivasi baru yang boleh dipakai PC lain. */
export function resetHwid(store, id, now = Date.now()) {
  return store.mutate((d) => {
    const c = mustFind(d, id);
    const { code, activation } = activationFor(now);
    c.tokenHash = null;
    c.hwid = null;
    c.activation = activation;
    return { id, code, expiresAt: activation.expiresAt };
  });
}

export function listClients(store, now = Date.now()) {
  return store.read({ fresh: true }).clients.map((c) => {
    const a = c.activation;
    let activation = "none";
    if (c.tokenHash && a?.usedAt) activation = "active";
    else if (a?.codeHash) activation = Date.parse(a.expiresAt) < now ? "code-expired" : "code-pending";
    return {
      id: c.id, subdomain: c.subdomain, enabled: c.enabled, activation,
      hwid: c.hwid ? `${c.hwid.slice(0, 8)}…` : null, lastLoginAt: c.lastLoginAt, createdAt: c.createdAt,
      appVersion: c.appVersion ?? null, codeExpiresAt: c.activation?.codeHash ? c.activation.expiresAt : null,
    };
  });
}

/* ── Aktivasi (/activate) ──────────────────────────────────────── */

/** Tukar kode sekali pakai → token jangka panjang. Mengembalikan null untuk SEMUA kegagalan (pesan generik). */
export function activate(store, { code, hwid, appVersion }, env, now = Date.now()) {
  const norm = normalizeCode(code);
  const hw = typeof hwid === "string" ? hwid.trim() : "";
  if (norm.length !== 16 || hw.length < 8 || hw.length > 128) return null;
  const hash = codeHash(norm);
  return store.mutate((d) => {
    const c = d.clients.find((x) => x.activation?.codeHash && safeEqualHex(x.activation.codeHash, hash));
    if (!c || !c.enabled) return null;
    if (c.activation.usedAt || Date.parse(c.activation.expiresAt) < now) return null;
    if (c.hwid && c.hwid !== hw) return null; // rotate: harus PC yang sama; ganti PC = reset-hwid
    const token = newToken();
    c.tokenHash = sha256(token);
    c.hwid = hw;
    c.activation = { codeHash: null, expiresAt: c.activation.expiresAt, usedAt: new Date(now).toISOString() };
    c.appVersion = typeof appVersion === "string" ? appVersion.slice(0, 32) : null;
    const host = env.TUNNEL_PUBLIC_HOST || "tunnel.lnkrs.cloud";
    const base = env.TUNNEL_BASE_DOMAIN || "lnkrs.cloud";
    return {
      clientId: c.id, subdomain: c.subdomain, serverAddr: host, serverPort: 443,
      publicUrl: `https://${c.subdomain}.${base}`, token, frpAuthToken: env.FRP_AUTH_TOKEN ?? "",
    };
  });
}

/** Pembatas laju sederhana per kunci (jendela geser). */
export function createLimiter(limit, windowMs) {
  const hits = new Map();
  return (key, now = Date.now()) => {
    const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (arr.length >= limit) { hits.set(key, arr); return false; }
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}

/* ── Plugin frps ───────────────────────────────────────────────── */

const ALLOW = { reject: false, unchange: true };
const deny = (reason = "unauthorized") => ({ reject: true, reject_reason: reason });

/**
 * Kontrak frps httpPlugins (op Login / NewProxy / Ping / NewWorkConn / NewUserConn). Selalu balas objek keputusan;
 * alasan sebenarnya hanya di log server (tanpa rahasia), klien hanya menerima "unauthorized".
 */
export function handlePluginOp(store, op, content, { log = () => {}, now = Date.now() } = {}) {
  const no = (why, id) => { log(`tolak ${op}: ${why}`, id); return deny(); };
  try {
    if (op === "Login") {
      const id = typeof content?.user === "string" ? content.user : "";
      const metas = content?.metas ?? {};
      const c = id ? store.findFresh(id) : null;
      if (!c) return no("user tidak dikenal", id);
      if (!c.enabled) return no("dinonaktifkan", id);
      if (!c.tokenHash || !c.hwid) return no("belum diaktivasi", id);
      if (!safeEqualHex(sha256(String(metas.token ?? "")), c.tokenHash)) return no("token salah", id);
      if (String(metas.hwid ?? "") !== c.hwid) return no("HWID tidak cocok", id);
      const last = c.lastLoginAt ? Date.parse(c.lastLoginAt) : 0;
      if (now - last > 60_000) {
        try { store.mutate((d) => { const x = d.clients.find((y) => y.id === id); if (x) x.lastLoginAt = new Date(now).toISOString(); }); } catch { /* non-kritis */ }
      }
      log("login ok", id);
      return ALLOW;
    }

    if (op === "NewProxy") {
      const id = String(content?.user?.user ?? "");
      const c = id ? store.find(id) : null;
      if (!c || !c.enabled || !c.tokenHash) return no("klien tidak aktif", id);
      if (String(content?.user?.metas?.hwid ?? "") !== c.hwid) return no("HWID tidak cocok", id);
      if (content?.proxy_type !== "http") return no(`tipe proxy ${content?.proxy_type} ditolak`, id);
      const name = String(content?.proxy_name ?? "");
      if (name !== PROXY_NAME && name !== `${id}.${PROXY_NAME}`) return no(`nama proxy ${name} ditolak`, id);
      if (content?.subdomain !== c.subdomain) return no("subdomain tidak sesuai registry", id);
      const nonEmpty = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "");
      if (nonEmpty(content?.custom_domains)) return no("custom_domains ditolak", id);
      const locs = Array.isArray(content?.locations) ? content.locations : [];
      if (locs.some((l) => l !== "/" && l !== "")) return no("locations ditolak", id);
      for (const key of ["http_user", "http_pwd", "http_password", "route_by_http_user"]) {
        if (nonEmpty(content?.[key])) return no(`${key} ditolak`, id);
      }
      log("proxy ok", id);
      return ALLOW;
    }

    // Revoke/rotate/disable untuk sesi frpc yang SUDAH login. Catatan (terbukti di tes integrasi dengan frps
    // asli): NewUserConn TIDAK dipanggil untuk proxy `http` (vhost), jadi pemutusan bertumpu pada:
    //  - Ping (heartbeat frpc, default tiap 30 dtk): ditolak → frps menutup sesi → proxy dilepas → halaman offline;
    //  - NewWorkConn: koneksi kerja baru ditolak → pool tidak terisi ulang walau sesi belum sempat ditutup.
    // NewUserConn tetap ditangani (berlaku untuk tipe non-http bila suatu saat dipakai).
    if (op === "Ping" || op === "NewWorkConn" || op === "NewUserConn") {
      const id = String(content?.user?.user ?? "");
      const c = id ? store.find(id) : null;
      if (!c || !c.enabled || !c.tokenHash) return no("klien tidak aktif", id);
      if (op !== "NewUserConn" && content?.user?.metas && String(content.user.metas.hwid ?? "") !== c.hwid) return no("HWID tidak cocok", id);
      return ALLOW;
    }

    return no(`op ${op} tidak didukung`);
  } catch (err) {
    log(`error ${op}: ${err?.message ?? err}`);
    return deny("internal");
  }
}

/* ── HTTP servers ──────────────────────────────────────────────── */

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error("body terlalu besar")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(new Error("JSON tidak valid")); }
    });
    req.on("error", reject);
  });
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

/** IP klien di belakang Traefik: entri TERKANAN X-Forwarded-For (ditambahkan Traefik), bukan yang bisa dipalsukan klien. */
export function clientIpOf(req) {
  const xff = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : (req.socket.remoteAddress ?? "?");
}

export function createPluginServer(store, { secret, log }) {
  const want = `/frp/${secret}`;
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method !== "POST" || !secret || !safeEqualHex(url.pathname, want)) {
      res.writeHead(404); res.end(); return;
    }
    try {
      const body = await readJson(req);
      const op = url.searchParams.get("op") || body?.op;
      send(res, 200, handlePluginOp(store, op, body?.content, { log }));
    } catch (err) {
      log(`plugin error: ${err.message}`);
      send(res, 200, deny("internal"));
    }
  });
}

export function createActivateServer(store, env, { log }) {
  const perIp = createLimiter(10, 10 * 60_000);
  const global = createLimiter(60, 60_000);
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/healthz") { send(res, 200, { ok: true }); return; }
    if (req.method !== "POST" || url.pathname !== "/activate") { res.writeHead(404); res.end(); return; }
    const ip = clientIpOf(req);
    if (!global("*") || !perIp(ip)) { log("activate: rate limit", ip); send(res, 429, { error: "Terlalu banyak percobaan. Coba lagi beberapa menit lagi." }); return; }
    try {
      const body = await readJson(req);
      const result = activate(store, body ?? {}, env);
      if (!result) { log("activate: gagal", ip); send(res, 400, { error: "Kode aktivasi tidak valid atau sudah kedaluwarsa." }); return; }
      log(`activate: ok ${result.clientId}`, ip);
      send(res, 200, result);
    } catch (err) {
      log(`activate error: ${err.message}`, ip);
      send(res, 400, { error: "Permintaan tidak valid." });
    }
  });
}

/* ── Admin API (panel erp-lunakeras; jaringan internal Docker saja) ──────────── */

export const ADMIN_TOKEN_MIN = 32;

function adminStatusOf(err) {
  const m = String(err?.message ?? "");
  if (m.includes("tidak ditemukan")) return 404;
  if (m.includes("sudah terdaftar") || m.includes("sudah dipakai")) return 409;
  return 400;
}

/**
 * API admin: dipanggil API erp-lunakeras lewat jaringan internal. JANGAN beri domain Dokploy.
 * Pertahanan berlapis: (1) bearer token constant-time, (2) request yang membawa header proxy
 * (X-Forwarded-*, X-Real-IP, Forwarded) ditolak 403 — artinya port ini keliru di-expose lewat Traefik,
 * (3) batas laju kegagalan per IP + global, (4) respons `no-store`, kode aktivasi hanya di respons
 * add/rotate/reset-hwid dan tidak pernah di-log.
 */
export function createAdminServer(store, env, { log }) {
  const token = String(env.TUNNEL_ADMIN_TOKEN ?? "");
  const reservedExtra = env.TUNNEL_RESERVED_SUBDOMAINS || "";
  const failPerIp = createLimiter(20, 10 * 60_000);
  const global = createLimiter(300, 60_000);
  const PROXY_HEADERS = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded"];
  return createServer(async (req, res) => {
    const ip = req.socket.remoteAddress ?? "?";
    const url = new URL(req.url ?? "/", "http://x");
    try {
      if (PROXY_HEADERS.some((h) => req.headers[h] !== undefined)) {
        log("admin: DITOLAK — request lewat proxy publik (port admin tidak boleh diberi domain)", ip);
        send(res, 403, { error: "forbidden" }); return;
      }
      if (!global("*")) { send(res, 429, { error: "rate limit" }); return; }
      const auth = String(req.headers.authorization ?? "");
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!token || !given || !safeEqualHex(given, token)) {
        if (!failPerIp(ip)) { log("admin: rate limit (token salah berulang)", ip); send(res, 429, { error: "rate limit" }); return; }
        log("admin: token salah", ip);
        send(res, 401, { error: "unauthorized" }); return;
      }
      const parts = url.pathname.split("/").filter(Boolean); // ["admin","clients",id?,action?]
      if (parts[0] !== "admin") { send(res, 404, { error: "not found" }); return; }
      const [, resource, id, action] = parts;
      if (resource === "health" && req.method === "GET") { send(res, 200, { ok: true }); return; }
      if (resource !== "clients") { send(res, 404, { error: "not found" }); return; }
      if (id !== undefined && !ID_RE.test(id)) { send(res, 400, { error: "id tidak valid" }); return; }

      if (!id && req.method === "GET") { send(res, 200, { clients: listClients(store) }); return; }
      if (!id && req.method === "POST") {
        const body = await readJson(req);
        const r = addClient(store, { id: body?.id, subdomain: body?.subdomain || undefined, reservedExtra });
        log(`admin: add ${r.id}`, ip);
        send(res, 201, r); return;
      }
      if (id && !action && req.method === "DELETE") { const r = removeClient(store, id); log(`admin: remove ${id}`, ip); send(res, 200, r); return; }
      if (id && action && req.method === "POST") {
        let r;
        if (action === "enable") r = setEnabled(store, id, true);
        else if (action === "disable") r = setEnabled(store, id, false);
        else if (action === "rotate") r = rotateClient(store, id);
        else if (action === "reset-hwid") r = resetHwid(store, id);
        else { send(res, 404, { error: "not found" }); return; }
        log(`admin: ${action} ${id}`, ip);
        send(res, 200, r); return;
      }
      send(res, 405, { error: "method not allowed" });
    } catch (err) {
      log(`admin error: ${err.message}`, ip);
      send(res, adminStatusOf(err), { error: String(err.message).slice(0, 200) });
    }
  });
}

/* ── CLI ───────────────────────────────────────────────────────── */

const USAGE = `Pemakaian: tunnel-auth.mjs <perintah>
  serve                                  jalankan plugin frps (:9000) + /activate (:9001)
  add <id> [--subdomain <sub>]           daftarkan toko, cetak kode aktivasi (sekali, TTL 24 jam)
  list                                   daftar toko (tanpa rahasia)
  enable <id> | disable <id>             aktif/nonaktifkan (berlaku <= 60 dtk)
  rotate <id>                            token lama mati + kode aktivasi baru (PC sama)
  reset-hwid <id>                        ganti PC master: lepas HWID + kode aktivasi baru
  remove <id>                            hapus toko
Env: REGISTRY_FILE (default /data/clients.json), TUNNEL_RESERVED_SUBDOMAINS (daftar tambahan, koma)`;

export function runCli(argv, env, out = console.log) {
  const [cmd, ...rest] = argv;
  const store = createStore(env.REGISTRY_FILE || "/data/clients.json");
  const reservedExtra = env.TUNNEL_RESERVED_SUBDOMAINS || "";
  const idArg = () => { if (!rest[0]) throw new Error("id wajib diisi"); return rest[0]; };
  const showCode = (r) => {
    out(`Toko        : ${r.id}${r.subdomain ? ` (subdomain ${r.subdomain})` : ""}`);
    out(`Kode aktivasi: ${r.code}`);
    out(`Berlaku s/d  : ${r.expiresAt}`);
    out("Kirim kode ini lewat jalur pribadi (bukan grup). Kode hanya tampil sekali dan sekali pakai.");
  };
  switch (cmd) {
    case "add": {
      const i = rest.indexOf("--subdomain");
      const subdomain = i >= 0 ? rest[i + 1] : undefined;
      showCode(addClient(store, { id: idArg(), subdomain, reservedExtra }));
      out("PENTING: sebelum menerbitkan, pastikan subdomain tidak bentrok dengan domain Dokploy/DNS lnkrs.cloud (lihat runbook).");
      return 0;
    }
    case "list": {
      const rows = listClients(store);
      if (!rows.length) out("(belum ada toko)");
      for (const r of rows) out(`${r.id}\tsub=${r.subdomain}\t${r.enabled ? "aktif" : "NONAKTIF"}\t${r.activation}\thwid=${r.hwid ?? "-"}\tlogin=${r.lastLoginAt ?? "-"}`);
      return 0;
    }
    case "enable": out(JSON.stringify(setEnabled(store, idArg(), true))); return 0;
    case "disable": out(JSON.stringify(setEnabled(store, idArg(), false))); return 0;
    case "remove": out(JSON.stringify(removeClient(store, idArg()))); return 0;
    case "rotate": showCode(rotateClient(store, idArg())); return 0;
    case "reset-hwid": showCode(resetHwid(store, idArg())); return 0;
    default: out(USAGE); return cmd ? 1 : 0;
  }
}

/* ── Main ──────────────────────────────────────────────────────── */

export function serve(env = process.env) {
  const secret = env.TUNNEL_PLUGIN_SECRET || "";
  if (secret.length < 24) { console.error("TUNNEL_PLUGIN_SECRET wajib diisi (>= 24 karakter)"); process.exit(2); }
  if (!env.FRP_AUTH_TOKEN) { console.error("FRP_AUTH_TOKEN wajib diisi"); process.exit(2); }
  const store = createStore(env.REGISTRY_FILE || "/data/clients.json");
  const log = (msg, who) => console.log(`${new Date().toISOString()} ${who ? `[${who}] ` : ""}${msg}`);
  const plugin = createPluginServer(store, { secret, log });
  const act = createActivateServer(store, env, { log });
  plugin.listen(Number(env.PLUGIN_PORT || 9000), "0.0.0.0", () => log(`plugin frps :${plugin.address().port}`));
  act.listen(Number(env.ACTIVATE_PORT || 9001), "0.0.0.0", () => log(`activate :${act.address().port}`));
  let admin = null;
  if (String(env.TUNNEL_ADMIN_TOKEN ?? "").length >= ADMIN_TOKEN_MIN) {
    admin = createAdminServer(store, env, { log });
    admin.listen(Number(env.ADMIN_PORT || 9002), "0.0.0.0", () => log(`admin API :${admin.address().port} (internal)`));
  } else {
    log(`admin API nonaktif (TUNNEL_ADMIN_TOKEN < ${ADMIN_TOKEN_MIN} karakter / kosong)`);
  }
  return { plugin, act, admin, store };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "serve") {
    serve();
  } else {
    try {
      process.exitCode = runCli([cmd, ...rest].filter((x) => x !== undefined), process.env);
    } catch (err) {
      console.error(`ERROR: ${err.message}`);
      process.exitCode = 1;
    }
  }
}
