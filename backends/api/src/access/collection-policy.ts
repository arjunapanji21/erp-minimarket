import { ForbiddenException } from "@nestjs/common";
import type { AuthedDevice } from "../devices/device-auth.guard";
import { isManagerUser, type AuthedUser } from "../auth/user-sessions.service";

/**
 * ACL per koleksi untuk REST generik `/collections` dan `/sync` (B06/B11/B20).
 * - Koleksi berawalan "_" adalah internal server (metadata perangkat, register).
 * - Koleksi keamanan/konfigurasi hanya ditulis dari PC master.
 * - Koleksi POS hanya ditulis lewat `/pos/*` (aturan bisnis ditegakkan di sana).
 * - Hash/salt/PIN tidak pernah keluar ke slave.
 */

export const SECRET_KEYS = new Set([
  "salt",
  "hash",
  "pinSalt",
  "pinHash",
  "password",
  "passwordHash",
  "pin",
]);

const SECRET_COLLECTIONS = new Set(["auth_accounts", "pos_users", "users"]);

const MASTER_WRITE_ONLY = new Set([
  "auth_accounts",
  "pos_users",
  "users",
  "roles",
  "pos_security_policy",
  "company_profile",
  "outlets",
  "pos_server_settings",
  "license_status",
  "erp_modules",
  "loyalty_config",
  "tax_settings",
  "currency_settings",
  "pos_payment_accounts",
]);

const POS_MANAGED = new Set(["pos_sales", "pos_shifts", "pos_approvals", "pos_exceptions", "pos_cash_movements", "pos_returns"]);

export function isReservedCollection(name: string): boolean {
  return name.startsWith("_");
}

export function collectionHasSecrets(name: string): boolean {
  return SECRET_COLLECTIONS.has(name);
}

export function stripSecretFields<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of SECRET_KEYS) delete out[key];
  return out as T;
}

/**
 * E14 — PC kasir (slave) tanpa sesi owner/admin/manager hanya boleh menulis
 * koleksi operasional kasir berikut (allow-list; koleksi baru = tertutup).
 * Data induk (inventory/harga, promo, voucher, stok, pembelian, keuangan,
 * HR, outlet, approval) wajib dari PC master atau sesi manager+ di slave.
 */
const SLAVE_CASHIER_WRITABLE = new Set([
  "members",
  "customers",
  "sales_orders",
  "delivery_orders",
  "quotations",
  "leads",
  "notifications",
  "messages",
  "reminders",
  "attendance",
  "timesheets",
  "audit_logs",
]);

/** Data sensitif: dari slave hanya bisa dibaca dengan sesi manager+ (akun, jejak audit, gaji). */
const SLAVE_MANAGER_READ_ONLY = new Set(["auth_accounts", "users", "audit_logs", "payroll"]);

/**
 * Log append-only: hanya boleh menambah baris, tidak mengubah/menghapus — R10: berlaku
 * juga untuk PC master (jejak audit perbaikan sistem tidak bisa dihapus siapa pun).
 */
const SLAVE_APPEND_ONLY = new Set(["audit_logs"]);

export type WriteOperation = "insert" | "update" | "delete";

export function isAppendOnlyForSlave(name: string): boolean {
  return SLAVE_APPEND_ONLY.has(name);
}

/** Boleh dibaca perangkat/pengguna ini? (dipakai juga untuk menyaring /sync/pull). */
export function mayReadCollection(name: string, device: AuthedDevice, user?: AuthedUser | null): boolean {
  if (isReservedCollection(name)) return false;
  if (device.role === "master") return true;
  return !SLAVE_MANAGER_READ_ONLY.has(name) || isManagerUser(user);
}

/** Koleksi yang disembunyikan dari /sync/pull untuk perangkat/pengguna ini. */
export function hiddenCollectionsFor(device: AuthedDevice, user?: AuthedUser | null): string[] {
  if (device.role === "master" || isManagerUser(user)) return [];
  return [...SLAVE_MANAGER_READ_ONLY];
}

export function assertCollectionReadable(name: string, device: AuthedDevice, user?: AuthedUser | null): void {
  if (isReservedCollection(name)) {
    throw new ForbiddenException(`Koleksi ${name} internal server`);
  }
  if (!mayReadCollection(name, device, user)) {
    throw new ForbiddenException(`Data ${name} hanya bisa dibuka oleh owner/admin/manager`);
  }
}

export function assertCollectionWritable(
  name: string,
  device: AuthedDevice,
  user?: AuthedUser | null,
  operation: WriteOperation = "update",
): void {
  if (isReservedCollection(name)) {
    throw new ForbiddenException(`Koleksi ${name} internal server`);
  }
  if (POS_MANAGED.has(name)) {
    throw new ForbiddenException(`Koleksi ${name} hanya bisa diubah lewat endpoint /pos`);
  }
  if (MASTER_WRITE_ONLY.has(name) && device.role !== "master") {
    throw new ForbiddenException(`Koleksi ${name} hanya bisa diubah dari PC master`);
  }
  if (SLAVE_APPEND_ONLY.has(name) && operation !== "insert") {
    throw new ForbiddenException(`Data ${name} hanya bisa ditambah, tidak bisa diubah/dihapus`);
  }
  // P1 #15: di PC master, koleksi sensitif tetap butuh sesi manager — dicek async
  // di assertMasterSensitiveWrite (bootstrap auth_accounts kosong dikecualikan).
  if (device.role === "master") return;
  if (!SLAVE_CASHIER_WRITABLE.has(name) && !isManagerUser(user)) {
    throw new ForbiddenException(
      `Data ${name} hanya bisa diubah oleh owner/admin/manager (login ulang di perangkat ini atau gunakan PC master)`,
    );
  }
}

/**
 * Data induk yang hanya boleh DIHAPUS dari PC master (B06): slave tetap bisa
 * menambah/mengubah, tetapi menghapus item katalog berdampak ke semua kasir.
 */
const MASTER_DELETE_ONLY = new Set(["inventory"]);

export function assertCollectionDeletable(name: string, device: AuthedDevice, user?: AuthedUser | null): void {
  assertCollectionWritable(name, device, user, "delete");
  if (MASTER_DELETE_ONLY.has(name) && device.role !== "master") {
    throw new ForbiddenException(`Data ${name} hanya bisa dihapus dari PC master`);
  }
}

/** true bila payload mencoba soft-delete (deletedAt terisi). */
export function isSoftDeletePayload(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const value = (body as Record<string, unknown>).deletedAt;
  return value !== undefined && value !== null && value !== "";
}

/** Secrets hanya untuk PC master (pemilik data akun); slave tidak pernah menerima hash. */
export function mayReadSecrets(device: AuthedDevice, requested: boolean): boolean {
  return requested && device.role === "master";
}

/**
 * P1 #15 — tulis koleksi MASTER_WRITE_ONLY dari PC master wajib sesi manager,
 * kecuali bootstrap: insert `auth_accounts` pertama saat belum ada akun hidup.
 */
export async function assertMasterSensitiveWrite(
  name: string,
  device: AuthedDevice,
  user: AuthedUser | null | undefined,
  operation: WriteOperation,
  countLiveAccounts: () => Promise<number>,
): Promise<void> {
  if (device.role !== "master") return;
  if (!MASTER_WRITE_ONLY.has(name)) return;
  if (isManagerUser(user)) return;
  if (name === "auth_accounts" && operation === "insert") {
    const live = await countLiveAccounts();
    if (live === 0) return;
  }
  throw new ForbiddenException(
    `Koleksi ${name} hanya bisa diubah oleh owner/admin/manager (login ulang di PC master)`,
  );
}
