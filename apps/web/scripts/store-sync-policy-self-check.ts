/**
 * Kebijakan sync slave: layar POS tidak mengunduh ulang toko,
 * dan batas nota lokal tidak dianggap data hilang.
 * Jalankan: node scripts/store-sync-policy-self-check.ts
 */
import assert from "node:assert/strict"
import {
  CASHIER_LIVE_COLLECTIONS,
  CRITICAL_CATCHUP_COLLECTIONS,
  SALES_LOCAL_CAP,
  isCashierLiveCollection,
  isCountGap,
  isCriticalCatchupCollection,
  isIncompleteHydrateFetch,
  slaveAutoSyncKind,
  syncScopeForRole,
} from "../src/lib/store-sync-policy.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

ok("nota di batas cache bukan gap walau master jauh lebih banyak", () => {
  assert.equal(isCountGap(SALES_LOCAL_CAP, 20_000, SALES_LOCAL_CAP), false)
  assert.equal(isCountGap(4_000, 20_000, SALES_LOCAL_CAP), true)
})

ok("katalog tanpa batas tetap gap bila lokal < 90%", () => {
  assert.equal(isCountGap(100, 1_000), true)
  assert.equal(isCountGap(950, 1_000), false)
  assert.equal(isCountGap(0, null), false)
  assert.equal(isCountGap(0, 0), false)
})

ok("kasir hanya data jual; owner/admin/manager seluruh toko per batch", () => {
  assert.equal(syncScopeForRole("cashier"), "cashier")
  assert.equal(syncScopeForRole("kasir"), "cashier")
  assert.equal(syncScopeForRole(null), "cashier")
  assert.equal(syncScopeForRole("admin"), "store")
  assert.equal(syncScopeForRole("superadmin"), "store")
  assert.equal(syncScopeForRole("super-admin"), "store")
  assert.equal(syncScopeForRole("manager"), "store")
  assert.equal(syncScopeForRole("Manajer"), "store")
  assert.equal(syncScopeForRole("owner"), "store")
  assert.equal(syncScopeForRole("pemilik"), "store")
  assert.equal(slaveAutoSyncKind(true), "cashier")
  assert.equal(slaveAutoSyncKind(false), "store")
})

ok("penerimaan barang dan keuangan tidak masuk tarikan kasir", () => {
  assert.equal(isCashierLiveCollection("inventory"), true)
  assert.equal(isCashierLiveCollection("promos"), true)
  assert.equal(isCashierLiveCollection("goods_receipts"), false)
  assert.equal(isCashierLiveCollection("stock_movements"), false)
  assert.equal(isCashierLiveCollection("gl"), false)
  assert.equal(isCashierLiveCollection("cash_bank"), false)
  assert.equal(CASHIER_LIVE_COLLECTIONS.length > 0, true)
})

ok("kasir mewarisi konfigurasi toko dari master (#58)", () => {
  for (const name of [
    "company_profile",
    "tax_settings",
    "currency_settings",
    "pos_payment_accounts",
    "loyalty_config",
  ] as const) {
    assert.equal(isCashierLiveCollection(name), true, name)
  }
})

ok("koleksi kritis catch-up mencakup impor SQL + GR + kas dasbor", () => {
  assert.equal(isCriticalCatchupCollection("inventory"), true)
  assert.equal(isCriticalCatchupCollection("vendors"), true)
  assert.equal(isCriticalCatchupCollection("customers"), true)
  assert.equal(isCriticalCatchupCollection("goods_receipts"), true)
  // Browser/server-only dasbor: cash_bank catch-up; valuations tetap on-demand (berat).
  assert.equal(isCriticalCatchupCollection("cash_bank"), true)
  assert.equal(isCriticalCatchupCollection("gl"), false)
  assert.equal(isCriticalCatchupCollection("valuations"), false)
  assert.ok(CRITICAL_CATCHUP_COLLECTIONS.includes("inventory"))
  assert.ok(CRITICAL_CATCHUP_COLLECTIONS.includes("cash_bank"))
  assert.ok(CRITICAL_CATCHUP_COLLECTIONS.length >= 6)
})

ok("unduhan hydrate kosong/kurang vs Nest ditolak", () => {
  assert.equal(isIncompleteHydrateFetch(0, 4573), true)
  assert.equal(isIncompleteHydrateFetch(100, 4573), true)
  assert.equal(isIncompleteHydrateFetch(4200, 4573), false)
  assert.equal(isIncompleteHydrateFetch(0, null), false)
  assert.equal(isIncompleteHydrateFetch(0, 0), false)
})

console.log(`store-sync-policy self-check: ${n} lulus`)
