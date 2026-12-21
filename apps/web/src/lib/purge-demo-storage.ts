import { bigStorageKeys } from "@/lib/big-storage"
import { isPosOutboxJournalKey } from "@/lib/pos-ledger-audit"
/**
 * Satu kali: hapus key localStorage bisnis yang berisi demo seed,
 * agar seedProfile blank tidak dihidupkan ulang dari data lama.
 * Preferensi perangkat (print, LAN, theme, language) dipertahankan.
 */

import { isSeedBlank } from "@/lib/seed-profile"

/** Naikkan versi bila daftar key purge bertambah (re-run sekali). */
const PURGE_FLAG = "starter.seed-purged"
const PURGE_VERSION = "2"

/** Prefix / key bisnis yang boleh di-purge. */
const BUSINESS_KEY_PREFIXES = [
  "starter.inventory",
  "starter.sales",
  "starter.procurement",
  "starter.finance",
  "starter.hr",
  "starter.mfg",
  "starter.projects",
  "starter.pos.",
  "starter.unit-master",
  "starter.employees",
  "starter.files",
  "starter.reminders",
  "starter.notifications",
  "starter.notifications-inbox",
  "starter.audit",
  "starter.settings.audit-logs",
  "starter.approvals",
  "starter.settings.approvals",
  "starter.messages",
  "starter.bom",
  "starter.quality",
  "starter.material",
  "starter.work-order",
  "starter.fixed-assets",
  "starter.budgeting",
  "starter.gl",
  "starter.ar",
  "starter.ap",
  "starter.cash",
  "starter.valuation",
  "starter.stock",
  "starter.movement",
  "starter.promo",
  "starter.member",
  "starter.voucher",
  "starter.customer",
  "starter.vendor",
  "starter.lead",
  "starter.quotation",
  "starter.delivery",
  "starter.po",
  "starter.gr",
  "starter.team",
  "starter.outlets",
]

/** Key perangkat / non-bisnis — jangan dihapus. */
const PRESERVE_EXACT = new Set([
  PURGE_FLAG,
  "starter.print.settings",
  "starter.lan.master-host",
  "starter.lan.device-token",
  "starter.lan.device-id",
  "starter.lan.browser-id",
  "starter.cloud.relay",
  "starter.ui-language",
  "starter.active-outlet",
  "starter.company-profile",
  "starter.branding",
  "starter.app-settings",
  "starter.account-avatar",
  "starter.notification-prefs",
  "starter.license",
  "starter.dev-device-id",
  "starter.theme",
  "theme",
  "starter.setup.completed",
  "starter.auth.accounts",
  "starter.auth.session",
  "starter.trial.startedAt",
])

function shouldPurgeKey(key: string): boolean {
  if (PRESERVE_EXACT.has(key)) return false
  if (key.startsWith("starter.license")) return false
  // Antrean kirim POS yang belum sampai ke master bukan data demo.
  if (isPosOutboxJournalKey(key)) return false
  return BUSINESS_KEY_PREFIXES.some(
    (prefix) => key === prefix || key.startsWith(prefix),
  )
}

/** Jalankan sekali di boot bila seedProfile = blank. */
export function purgeDemoStorageIfNeeded(): void {
  if (!isSeedBlank()) return
  if (typeof localStorage === "undefined") return
  try {
    if (localStorage.getItem(PURGE_FLAG) === PURGE_VERSION) return
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key) keys.push(key)
    }
    // Kunci besar tinggal di IndexedDB (big-storage) — ikut dipurge.
    keys.push(...bigStorageKeys())
    for (const key of keys) {
      if (shouldPurgeKey(key)) localStorage.removeItem(key)
    }
    localStorage.setItem(PURGE_FLAG, PURGE_VERSION)
  } catch {
    /* ignore */
  }
}
