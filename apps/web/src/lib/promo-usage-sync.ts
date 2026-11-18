/**
 * #227 (follow-up #197): the promo quota is enforced on the master from completed sales, while
 * each device keeps its own `usedCount` (increments made on other PCs are lost). Pull the master
 * count and raise the local counter so promo pages and the POS see the real usage.
 */
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, loadLanDeviceToken } from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"
import { loadPromos, persistPromos, type Promo } from "@/lib/promo-store"

const TIMEOUT_MS = 5_000

/** Raise each promo's `usedCount` to the master count (never lowers it). Pure. */
export function mergePromoUsage(promos: Promo[], usage: Record<string, number>): { promos: Promo[]; changed: number } {
  let changed = 0
  const next = promos.map((promo) => {
    const master = Math.floor(Number(usage[promo.id]) || 0)
    if (master <= promo.usedCount) return promo
    changed += 1
    return { ...promo, usedCount: master }
  })
  return { promos: changed > 0 ? next : promos, changed }
}

export async function fetchMasterPromoUsage(): Promise<Record<string, number> | null> {
  const base = resolveKitApiBaseUrl()
  if (!base) return null
  const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${base}/pos/promos/usage`, {
      headers: token ? { "x-device-token": token, ...lanUserSessionHeaders() } : {},
      cache: "no-store",
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    const body = (await res.json()) as { usage?: Record<string, number> }
    return body.usage && typeof body.usage === "object" ? body.usage : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Best-effort: returns the number of promos whose counter was raised (0 when offline). */
export async function refreshPromoUsageFromMaster(): Promise<number> {
  const usage = await fetchMasterPromoUsage()
  if (!usage) return 0
  const { promos, changed } = mergePromoUsage(loadPromos(), usage)
  if (changed > 0) persistPromos(promos)
  return changed
}
