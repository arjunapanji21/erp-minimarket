/**
 * Cakupan unduhan slave menurut role yang sedang login.
 * Kasir: katalog jual saja. Owner/admin/manager: seluruh toko, per batch.
 * Sedang membayar: tetap katalog jual saja, apa pun role-nya.
 */
import { getSession } from "@/lib/auth"
import { isCashierMidSale } from "@/lib/cashier-presence"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { activeLanUserSession } from "@/lib/lan-user-session"
import { syncScopeForRole } from "@/lib/store-sync-policy"

export function currentUserRole(): string | null {
  return activeLanUserSession()?.role || getSession()?.role || null
}

/** true = jangan unduh GR, keuangan, atau riwayat penuh. */
export function limitsSyncToCashierData(): boolean {
  if (isCashierMidSale()) return true
  if (!isLanSlaveDevice()) return false
  return syncScopeForRole(currentUserRole()) === "cashier"
}
