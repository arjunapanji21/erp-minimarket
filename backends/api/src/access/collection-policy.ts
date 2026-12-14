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
  "theme_settings",
  "branding_settings",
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

/**
 * Cashier PC (slave) rules for stock and purchasing:
 * - Purchases (PO/GR) need an owner/admin/manager login, also on a cashier PC; a kasir login is
 *   refused with PURCHASE_MANAGER_REQUIRED. A manager's GR is processed in full (item cost/price,
 *   new vendor, AP, GL) because those writes are manager writes anyway.
 * - Stock movements (adjustments): any login verified by the master (kasir included); the master
 *   stamps who and which PC (access/write-attribution.ts). No session = refused, so nobody is
 *   anonymous. Deletes stay owner/admin/manager only.
 * - Items: a kasir login may add NEW items; editing existing items (price) stays manager-only.
 */
const PURCHASE_COLLECTIONS = new Set(["goods_receipts", "purchase_orders"]);
const SLAVE_STOCK_WRITABLE = new Set(["stock_movements"]);
const SLAVE_POSTING_INSERT_ONLY = new Set(["inventory"]);

export const PURCHASE_MANAGER_REQUIRED =
  "Pembelian (PO/GR) dari PC kasir hanya bisa diposting oleh login Admin, Pemilik, atau Manager — login kasir tidak bisa";
export const STOCK_LOGIN_REQUIRED =
  "Mutasi stok dari PC kasir wajib login yang terverifikasi master (agar tercatat siapa yang mencatat) — login ulang saat master terhubung";

/** Kasir login on a slave may post to this collection (stock movements, new items). */
export function isSlavePostingCollection(name: string): boolean {
  return SLAVE_STOCK_WRITABLE.has(name) || SLAVE_POSTING_INSERT_ONLY.has(name);
}

/**
 * #18 — ALLOW-LIST baca untuk perangkat kasir (slave) tanpa sesi owner/admin/manager.
 * Koleksi baru = tertutup sampai didaftarkan di sini. Daftar kasir mengikuti
 * CASHIER_LIVE_COLLECTIONS di web (`store-sync-policy.ts`) + koleksi operasional yang
 * boleh ditulis kasir + data POS. Back-office (keuangan, pengadaan, HR, arsip, kartu stok,
 * akun, audit) hanya untuk master atau sesi manager+.
 */
const SLAVE_CASHIER_READABLE = new Set([
  // katalog & konfigurasi toko yang harus seragam di tiap PC kasir
  "inventory",
  "promos",
  "members",
  "voucher_programs",
  "pos_security_policy",
  "unit_master",
  "product_groups",
  "product_categories",
  "loyalty_config",
  "company_profile",
  "tax_settings",
  "currency_settings",
  "pos_payment_accounts",
  "pos_server_settings",
  "outlets",
  "roles",
  "stock_locations",
  "erp_modules",
  "theme_settings",
  "branding_settings",
  // status lisensi (trade-off ADR-008: slave perlu status; lihat issue #18 butir 3)
  "license_status",
  // data POS (nota, shift, approval) — rahasia PIN dibuang stripSecretFields
  "pos_users",
  "pos_sales",
  "pos_shifts",
  "pos_approvals",
  "pos_exceptions",
  "pos_cash_movements",
  "pos_returns",
  // operasional kasir yang juga boleh ditulis slave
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
]);

/** Data sensitif eksplisit (untuk filter SQL /sync/pull); selebihnya ditolak oleh allow-list di atas. */
const SLAVE_MANAGER_READ_ONLY = new Set([
  "auth_accounts",
  "users",
  "audit_logs",
  "payroll",
  "employees",
  "team",
  "projects",
  "vendors",
  "goods_receipts",
  "purchase_orders",
  "stock_taking",
  "stock_movements",
  "material_issuance",
  "bom",
  "work_orders",
  "quality_checks",
  "cash_bank",
  "finance",
  "ap",
  "ar",
  "gl",
  "budgeting",
  "fixed_assets",
  "valuations",
  "performance",
  "files",
]);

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
  if (isManagerUser(user)) return true;
  return SLAVE_CASHIER_READABLE.has(name);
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
  if (isManagerUser(user)) return;
  if (PURCHASE_COLLECTIONS.has(name)) throw new ForbiddenException(PURCHASE_MANAGER_REQUIRED);
  if (SLAVE_STOCK_WRITABLE.has(name) && operation !== "delete") {
    if (!user) throw new ForbiddenException(STOCK_LOGIN_REQUIRED);
    return;
  }
  if (SLAVE_POSTING_INSERT_ONLY.has(name) && operation === "insert") return;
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
