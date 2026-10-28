import { Inject, Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { DATA_STORE, type DataStore, type EntityRow } from "../database";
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
const SESSION_TTL_MS = 24 * 60 * 60_000;

export type AuthedUser = { accountId: string; role: string };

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
export class UserSessionsService {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  async issue(deviceId: string, account: EntityRow): Promise<{ token: string; expiresAt: string }> {
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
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
    });
    return { token, expiresAt };
  }

  /** Sesi valid → user; token asing/kedaluwarsa/perangkat lain/akun hilang → null. */
  async resolve(token: string | undefined, deviceId: string): Promise<AuthedUser | null> {
    if (!token || token.length > 200) return null;
    const row = await this.db.get(USER_SESSIONS, hashToken(token));
    if (!row || row.deletedAt) return null;
    if (row.deviceId !== deviceId) return null;
    if (Date.parse(String(row.expiresAt ?? "")) <= Date.now()) return null;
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
