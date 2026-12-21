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
  REMOTE_CRITICAL_CATCHUP_COLLECTIONS,
  REMOTE_LIVE_COLLECTIONS,
  isRemoteLiveCollection,
  catchupCollectionsFor,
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

ok("klien jarak jauh: hanya paket data kasir + konfigurasi shell, tanpa data transaksi/back-office", () => {
  for (const name of CASHIER_LIVE_COLLECTIONS) assert.equal(REMOTE_LIVE_COLLECTIONS.includes(name), true, name)
  for (const name of ["roles", "erp_modules", "license_status", "outlets", "approvals"]) {
    assert.equal(isRemoteLiveCollection(name), true, name)
  }
  for (const name of ["vendors", "purchase_orders", "goods_receipts", "stock_movements", "customers", "cash_bank", "stock_locations", "gl", "ap", "ar"]) {
    assert.equal(isRemoteLiveCollection(name), false, `${name} dibaca langsung dari master`)
  }
  assert.deepEqual(
    [...REMOTE_CRITICAL_CATCHUP_COLLECTIONS].sort(),
    ["inventory", "members", "product_categories", "product_groups", "promos", "unit_master"],
  )
  for (const name of REMOTE_CRITICAL_CATCHUP_COLLECTIONS) assert.equal(isRemoteLiveCollection(name), true, name)
})

/**
 * Model putaran catch-up (cermin ensureCollectionsCaughtUp): selisih jumlah lokal vs master → batalkan cursor
 * dan unduh ulang paket. Putaran berikutnya hanya berhenti bila tak ada selisih yang tersisa.
 */
function simulateCatchupPasses(opts: { serverOnly: boolean; local: Record<string, number>; remote: Record<string, number>; passes: number }) {
  let invalidations = 0
  let downloads = 0
  for (let pass = 0; pass < opts.passes; pass++) {
    const wanted = catchupCollectionsFor(REMOTE_CRITICAL_CATCHUP_COLLECTIONS, { serverOnly: opts.serverOnly })
    const stale = wanted.filter((name) => isCountGap(opts.local[name] ?? 0, opts.remote[name] ?? null))
    if (stale.length === 0) continue
    invalidations += 1
    downloads += REMOTE_LIVE_COLLECTIONS.length
  }
  return { invalidations, downloads }
}

const remoteCounts = { inventory: 30_001, members: 120, unit_master: 8, product_groups: 6, product_categories: 20, promos: 4 }
// Browser server-only: katalog tidak disalin penuh (61 dari 30.001 SKU), koleksi kecil lengkap.
const browserLocal = { ...remoteCounts, inventory: 61 }

ok("server-only: selisih SKU bukan stale → siklus catch-up berhenti (0 unduhan ulang walau diulang)", () => {
  assert.deepEqual(catchupCollectionsFor(["inventory", "members"], { serverOnly: true }), ["members"])
  const out = simulateCatchupPasses({ serverOnly: true, local: browserLocal, remote: remoteCounts, passes: 20 })
  assert.equal(out.invalidations, 0)
  assert.equal(out.downloads, 0)
})

ok("bukti penyebab lama: tanpa pengecualian, tiap putaran membatalkan cursor dan mengunduh ulang paket", () => {
  const out = simulateCatchupPasses({ serverOnly: false, local: browserLocal, remote: remoteCounts, passes: 20 })
  assert.equal(out.invalidations, 20)
  assert.equal(out.downloads, 20 * REMOTE_LIVE_COLLECTIONS.length)
})

ok("server-only tetap memeriksa koleksi kecil yang memang disalin (members kosong = stale)", () => {
  const out = simulateCatchupPasses({ serverOnly: true, local: { ...browserLocal, members: 0 }, remote: remoteCounts, passes: 3 })
  assert.equal(out.invalidations, 3)
})

ok("PC master & PC kasir slave: katalog tetap diperiksa (tidak ada pengecualian)", () => {
  assert.deepEqual(catchupCollectionsFor(["inventory", "members"], { serverOnly: false }), ["inventory", "members"])
  assert.deepEqual(catchupCollectionsFor(CRITICAL_CATCHUP_COLLECTIONS, { serverOnly: false }), [...CRITICAL_CATCHUP_COLLECTIONS])
})

console.log(`store-sync-policy self-check: ${n} lulus`)
