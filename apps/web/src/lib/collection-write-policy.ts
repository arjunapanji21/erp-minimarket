/**
 * Mirror `backends/api/src/access/collection-policy.ts` (E14) di klien.
 * Slave kasir jangan mengantri sync yang pasti ditolak HTTP 403.
 */
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { hasManagerLanSession } from "@/lib/lan-user-session"

/** Hanya PC master yang boleh menulis (pairing/konfigurasi toko). */
export const CLIENT_MASTER_WRITE_ONLY = new Set([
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
])

/** Koleksi POS — tulis lewat `/pos/*`, bukan REST generik. */
const POS_MANAGED = new Set([
  "pos_sales",
  "pos_shifts",
  "pos_approvals",
  "pos_exceptions",
  "pos_cash_movements",
  "pos_returns",
])

/**
 * Allow-list tulis slave tanpa sesi owner/admin/manager.
 * Keuangan (gl, cash_bank, ap, ar), stok, harga, promo → master atau manager+.
 */
export const CLIENT_SLAVE_CASHIER_WRITABLE = new Set([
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
])

/** Apakah perangkat/sesi ini boleh push koleksi ke Nest? */
export function mayPushCollectionToMaster(collection: string): boolean {
  if (!isLanSlaveDevice()) return true
  if (CLIENT_MASTER_WRITE_ONLY.has(collection)) return false
  if (POS_MANAGED.has(collection)) return false
  if (hasManagerLanSession()) return true
  return CLIENT_SLAVE_CASHIER_WRITABLE.has(collection)
}

export function isForbiddenSyncError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "")
  return /\b403\b/i.test(msg) || /forbidden/i.test(msg) || /hanya bisa diubah/i.test(msg)
}
