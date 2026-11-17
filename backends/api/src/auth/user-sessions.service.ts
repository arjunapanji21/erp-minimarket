import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { DATA_STORE, inTransaction, type DataStore, type EntityRow } from "../database";
import { hashToken } from "../devices/devices.service";

/**
 * Sesi pengguna per perangkat (E14). Token perangkat hanya membuktikan PC mana
 * yang memanggil; untuk slave (PC kasir) server juga perlu tahu SIAPA yang
 * login agar data induk (harga, promo, stok, akun, audit) hanya bisa diubah/
 * dibaca oleh owner/admin/manager. Sesi diterbitkan oleh `/auth/verify`
 * (kata sandi dicocokkan di master), terikat ke perangkat, disimpan sebagai
 * hash di koleksi internal `_user_sessions`, dan role dibaca ulang dari
 * `auth_accounts` pada setiap request (akun dihapus/diturunkan → langsung berlaku).
 */
export const USER_SESSIONS = "_user_sessions";
const SESSION_PRUNE_GRACE_MS = 30 * 24 * 60 * 60_000;
const SESSION_PRUNE_EVERY_MS = 24 * 60 * 60_000;
/**
 * Sesi pengguna master/slave: tidak kedaluwarsa otomatis.
 * Cabut hanya lewat `/auth/logout` (tombol Keluar di UI).
 * `expiresAt` kosong = tanpa batas; nilai ISO lama (≤ now) tetap ditolak agar
 * sesi 24 jam yang sudah terbit sebelum perubahan ini bisa diganti login ulang.
 */

export type AuthedUser = { accountId: string; role: string };

/**
 * #78 (B4): batas sesi untuk pemakaian lewat akses online (listener tunnel).
 * Sesi LAN tetap tanpa kedaluwarsa (perilaku lama); sesi yang dipakai/diterbitkan
 * lewat tunnel dibatasi umur absolut + idle.
 */
export type RemoteSessionPolicy = { maxAgeMs: number; idleMs: number; touchEveryMs: number };

function positiveMs(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function remoteSessionPolicy(env: NodeJS.ProcessEnv = process.env): RemoteSessionPolicy {
  return {
    maxAgeMs: positiveMs(env.KIT_REMOTE_SESSION_MAX_AGE_MS, 7 * 24 * 60 * 60_000),
    idleMs: positiveMs(env.KIT_REMOTE_SESSION_IDLE_MS, 12 * 60 * 60_000),
    touchEveryMs: positiveMs(env.KIT_REMOTE_SESSION_TOUCH_MS, 5 * 60_000),
  };
}

/** Sesi masih sah untuk request remote? (murni, untuk test). */
export function remoteSessionAllowed(
  row: { createdAt?: unknown; lastSeenAt?: unknown },
  now: number,
  policy: RemoteSessionPolicy,
): boolean {
  const created = Date.parse(String(row.createdAt ?? ""));
  if (!Number.isFinite(created) || now - created > policy.maxAgeMs) return false;
  const seen = Date.parse(String(row.lastSeenAt ?? row.createdAt ?? ""));
  if (!Number.isFinite(seen) || now - seen > policy.idleMs) return false;
  return true;
}

const ROLE_ALIASES: Record<string, string> = {
  kasir: "cashier",
  "cash-ier": "cashier",
  pemilik: "owner",
  administrator: "admin",
  "super-admin": "superadmin",
  manajer: "manager",
};

export function normalizeRole(role: unknown): string {
  const key = String(role ?? "").trim().toLowerCase().replace(/\s+/g, "-");
  return ROLE_ALIASES[key] ?? key;
}

/** Role back office yang boleh mengubah data induk & membaca data sensitif dari PC kasir. */
export const MANAGER_ROLES = new Set(["owner", "superadmin", "admin", "manager"]);

export function isManagerUser(user: AuthedUser | null | undefined): boolean {
  return Boolean(user && MANAGER_ROLES.has(normalizeRole(user.role)));
}

@Injectable()
export class UserSessionsService implements OnModuleInit, OnModuleDestroy {
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  onModuleInit(): void {
    // #189: housekeeping at start and then daily (never blocks startup, never throws).
    void this.pruneStale();
    this.pruneTimer = setInterval(() => void this.pruneStale(), SESSION_PRUNE_EVERY_MS);
    this.pruneTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
  }

  /**
   * #189: physically delete sessions that are logged out or expired for more than the grace
   * period. Rows are internal (`_user_sessions`, not synced), so no sync_log entry is needed.
   */
  async pruneStale(now = Date.now(), graceMs = SESSION_PRUNE_GRACE_MS): Promise<number> {
    if (!this.db.query || !this.db.runInTransaction) return 0;
    try {
      const cutoff = new Date(now - graceMs).toISOString();
      const where = `collection = ? AND ((deleted_at IS NOT NULL AND deleted_at < ?)
        OR (COALESCE(json_extract(data, '$.expiresAt'), '') <> '' AND json_extract(data, '$.expiresAt') < ?))`;
      const params = [USER_SESSIONS, cutoff, cutoff];
      const counted = await this.db.query(`SELECT COUNT(*) AS n FROM entities WHERE ${where}`, params);
      const n = Number(counted[0]?.n ?? 0);
      if (n > 0) await this.db.runInTransaction([{ sql: `DELETE FROM entities WHERE ${where}`, params }]);
      return n;
    } catch (error) {
      console.warn("[sessions] prune gagal:", error instanceof Error ? error.message : error);
      return 0;
    }
  }

  /**
   * Terbitkan sesi pengguna terikat perangkat.
   * - Default (Tauri master/slave): sesi lama tetap valid sampai logout — beberapa
   *   role bisa punya token aktif di perangkat yang sama (E14 / enforcement).
   * - `exclusiveDevice` (klien browser #68): satu sesi aktif per perangkat —
   *   login baru menendang semua sesi lama di device itu.
   */
  async issue(
    deviceId: string,
    account: EntityRow,
    opts?: { exclusiveDevice?: boolean; remote?: boolean },
  ): Promise<{ token: string; expiresAt: string }> {
    if (opts?.exclusiveDevice) {
      // #68: satu sesi aktif per perangkat browser — login baru menendang sesi lama.
      await this.revokeAllForDevice(deviceId);
    }
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    // Kosong = no-expiry (client & resolve menganggap tidak ada batas waktu).
    // #78: sesi yang terbit lewat akses online punya umur absolut.
    const expiresAt = opts?.remote ? new Date(now.getTime() + remoteSessionPolicy().maxAgeMs).toISOString() : "";
    await this.db.put(USER_SESSIONS, {
      id: hashToken(token),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      version: 1,
      deletedAt: null,
      originDeviceId: deviceId,
      deviceId,
      accountId: String(account.id),
      expiresAt,
      lastSeenAt: now.toISOString(),
      ...(opts?.remote ? { issuedRemote: true } : {}),
    });
    return { token, expiresAt };
  }

  /** Cabut semua sesi pengguna pada perangkat (browser exclusive login / revoke perangkat). */
  async revokeAllForDevice(deviceId: string): Promise<number> {
    const id = String(deviceId ?? "").trim();
    if (!id) return 0;
    // Hanya sesi hidup milik perangkat ini (filter di SQL, bukan memuat semua sesi), dalam satu transaksi.
    const rows = await this.db.find(USER_SESSIONS, { deviceId: id });
    const now = new Date().toISOString();
    return inTransaction(this.db, async () => {
      let n = 0;
      for (const row of rows) {
        if (row.deletedAt) continue;
        await this.db.put(USER_SESSIONS, {
          ...row,
          deletedAt: now,
          updatedAt: now,
          version: Number(row.version ?? 1) + 1,
        });
        n += 1;
      }
      return n;
    });
  }

  /** Sesi valid → user; token asing/kedaluwarsa/perangkat lain/akun hilang → null. */
  async resolve(
    token: string | undefined,
    deviceId: string,
    opts?: { remote?: boolean; now?: number },
  ): Promise<AuthedUser | null> {
    if (!token || token.length > 200) return null;
    const row = await this.db.get(USER_SESSIONS, hashToken(token));
    if (!row || row.deletedAt) return null;
    if (row.deviceId !== deviceId) return null;
    const expRaw = String(row.expiresAt ?? "").trim();
    if (expRaw) {
      const expMs = Date.parse(expRaw);
      if (Number.isFinite(expMs) && expMs <= Date.now()) return null;
    }
    if (opts?.remote) {
      // #78: request lewat tunnel — sesi apa pun (termasuk yang terbit di LAN) dibatasi umur + idle.
      const policy = remoteSessionPolicy();
      const now = opts.now ?? Date.now();
      if (!remoteSessionAllowed(row, now, policy)) return null;
      const seen = Date.parse(String(row.lastSeenAt ?? row.createdAt ?? ""));
      if (!Number.isFinite(seen) || now - seen >= policy.touchEveryMs) {
        await this.db.put(USER_SESSIONS, {
          ...row,
          lastSeenAt: new Date(now).toISOString(),
          version: Number(row.version ?? 1) + 1,
        });
      }
    }
    const account = await this.db.get("auth_accounts", String(row.accountId ?? ""));
    if (!account || account.deletedAt) return null;
    return { accountId: String(account.id), role: normalizeRole(account.role ?? "cashier") };
  }

  async revoke(token: string | undefined): Promise<void> {
    if (!token) return;
    const id = hashToken(token);
    const row = await this.db.get(USER_SESSIONS, id);
    if (!row || row.deletedAt) return;
    const now = new Date().toISOString();
    await this.db.put(USER_SESSIONS, { ...row, deletedAt: now, updatedAt: now, version: Number(row.version ?? 1) + 1 });
  }
}
