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

/**
 * Cashier PC rules (mirror of backends/api collection-policy):
 * - Purchases (PO/GR) and vendors: owner/admin/manager login only, also on a cashier PC.
 * - Stock movements (adjustments): any login verified by the master; the master stamps who + PC.
 *   Without a master session the server refuses and the rows stay queued until someone logs in.
 * - Items: a kasir login sends NEW items only; editing existing items (price) stays manager-only.
 * Deletes stay manager-only.
 */
export const CLIENT_SLAVE_POSTING_WRITABLE = new Set(["stock_movements"])
export const CLIENT_SLAVE_POSTING_INSERT_ONLY = new Set(["inventory"])
const CLIENT_PURCHASE_COLLECTIONS = new Set(["goods_receipts", "purchase_orders"])
/** Mirror of the master's MASTER_DELETE_ONLY: deletes only from the master PC, whatever the login. */
const CLIENT_MASTER_DELETE_ONLY = new Set(["inventory"])

export const PURCHASE_MANAGER_REQUIRED =
  "Pembelian (PO/GR) dari PC kasir hanya bisa diposting oleh login Admin, Pemilik, atau Manager — login kasir tidak bisa."

/** Pure: why this login may not post a purchase on this PC (null = allowed). */
export function purchaseBlockedReasonFor(ctx: { slave: boolean; manager: boolean }): string | null {
  return ctx.slave && !ctx.manager ? PURCHASE_MANAGER_REQUIRED : null
}

/** Shown before posting a PO / GR on this PC (null = allowed). */
export function purchasePostingBlockedReason(): string | null {
  return purchaseBlockedReasonFor({ slave: isLanSlaveDevice(), manager: hasManagerLanSession() })
}

export function isPurchaseCollection(collection: string): boolean {
  return CLIENT_PURCHASE_COLLECTIONS.has(collection)
}

/** What this PC/session may send for a collection: everything, only new rows, or nothing. */
export type PushScope = "all" | "insert-only" | "none"

/** Pure policy (testable): see `collectionPushScope`. */
export function pushScopeFor(
  collection: string,
  ctx: { slave: boolean; manager: boolean },
): PushScope {
  if (!ctx.slave) return "all"
  if (CLIENT_MASTER_WRITE_ONLY.has(collection)) return "none"
  if (POS_MANAGED.has(collection)) return "none"
  if (ctx.manager) return "all"
  if (CLIENT_SLAVE_CASHIER_WRITABLE.has(collection)) return "all"
  if (CLIENT_SLAVE_POSTING_WRITABLE.has(collection)) return "all"
  if (CLIENT_SLAVE_POSTING_INSERT_ONLY.has(collection)) return "insert-only"
  return "none"
}

export function collectionPushScope(collection: string): PushScope {
  return pushScopeFor(collection, { slave: isLanSlaveDevice(), manager: hasManagerLanSession() })
}

/** Stock data a kasir login posts but cannot read back (no server listing for it). */
export function isSlavePostingCollection(collection: string): boolean {
  return CLIENT_SLAVE_POSTING_WRITABLE.has(collection) || CLIENT_SLAVE_POSTING_INSERT_ONLY.has(collection)
}

/**
 * Ops a cashier login may send for a purchasing collection: deletes (and soft deletes) stay
 * manager-only, insert-only collections send new rows only. Held ops are not dropped from the
 * local data: they are planned again on the next sync (e.g. after a manager logs in).
 */
export function opAllowedForScope(
  op: { kind: "create" | "update" | "remove"; patch?: Record<string, unknown> },
  scope: PushScope,
  ctx: { slave: boolean; manager: boolean; collection: string },
): boolean {
  if (scope === "none") return false
  if (scope === "insert-only") return op.kind === "create"
  const deletedAt = op.patch?.deletedAt
  const isDelete =
    op.kind === "remove" || (op.kind === "update" && deletedAt !== undefined && deletedAt !== null && deletedAt !== "")
  // The master refuses these deletes from any cashier PC login, and it refuses the WHOLE batch,
  // so one held delete would also stop new items in the same batch from arriving.
  if (ctx.slave && isDelete && CLIENT_MASTER_DELETE_ONLY.has(ctx.collection)) return false
  if (!ctx.slave || ctx.manager || !isSlavePostingCollection(ctx.collection)) return true
  return !isDelete
}

/** Apakah perangkat/sesi ini boleh push koleksi ke Nest? */
export function mayPushCollectionToMaster(collection: string): boolean {
  return collectionPushScope(collection) !== "none"
}

export function isForbiddenSyncError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "")
  return /\b403\b/i.test(msg) || /forbidden/i.test(msg) || /hanya bisa diubah/i.test(msg)
}
