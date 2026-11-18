// #222: PPN Masukan / Keluaran for PKP stores; non-PKP keeps PPN in inventory cost.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/gr-ppn-self-check.ts
import assert from "node:assert/strict"

const mem = new Map<string, string>()
class StorageShim {
  getItem(k: string) { return mem.get(k) ?? null }
  setItem(k: string, v: string) { mem.set(k, String(v)) }
  removeItem(k: string) { mem.delete(k) }
  clear() { mem.clear() }
  key(i: number) { return [...mem.keys()][i] ?? null }
  get length() { return mem.size }
}
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.sessionStorage = new StorageShim()
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage, location: { hostname: "localhost", search: "" } }
g.Event = class {}
g.CustomEvent = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const br = await import("../src/lib/gr-ap-bridge.ts")
const tax = await import("../src/lib/tax-settings.ts")
const pt = await import("../src/lib/gr-purchase-tax.ts")
const glb = await import("../src/lib/ops-gl-bridge.ts")
const posb = await import("../src/lib/pos-finance-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
const bal = (id: string) => gl.buildAccountRows(gl.loadGlStore()).find((r) => r.id === id)?.balance ?? 0
const setPkp = (pkp: boolean) => localStorage.setItem(tax.TAX_SETTINGS_KEY, JSON.stringify({ ...tax.DEFAULT_TAX_SETTINGS, pkp }))

const mk = (number: string, mode: string): any => ({
  id: "gr-" + number, number, vendor: "PT Pemasok", vendorId: "", poId: "", poNumber: "—", date: "2026-11-10",
  status: "posted", invoiceStatus: "unpaid", purchaseTaxMode: mode, purchaseTaxPercent: 11,
  lines: [{ poLineId: "", description: "Beras", unit: "pcs", orderedQty: 0, receivedQty: 10, unitCost: 100_000 }],
  createdAt: "", updatedAt: "",
})

// --- Settings ---
ok(tax.loadTaxSettings().pkp === false, "default store is non-PKP")

// --- Inventory unit cost per PPN treatment ---
ok(pt.inventoryUnitCost(100_000, "exclude", 11, false) === 111_000, "non-PKP exclude: PPN added to cost")
ok(pt.inventoryUnitCost(111_000, "include", 11, false) === 111_000, "non-PKP include: cost as entered")
ok(Math.round(pt.inventoryUnitCost(111_000, "include", 11, true)) === 100_000, "PKP include: cost is DPP")
ok(pt.inventoryUnitCost(100_000, "exclude", 11, true) === 100_000, "PKP exclude: cost is DPP")
ok(pt.inventoryUnitCost(100_000, "none", 11, true) === 100_000, "no PPN: unchanged")

// --- Non-PKP: whole bill to inventory (unchanged) ---
setPkp(false)
ok(br.postGrToAccountsPayable(mk("GRN-N1", "exclude")).ok === true, "non-PKP GR posts")
ok(bal("gla_sys_inventory") === 1_110_000 && bal("gla_sys_ap") === 1_110_000, "non-PKP: Dr Persediaan 1.110.000 / Cr Utang")
ok(bal("gla_sys_vat_in") === 0, "non-PKP: no PPN Masukan")

// --- PKP: split DPP / PPN Masukan ---
setPkp(true)
ok(br.postGrToAccountsPayable(mk("GRN-P1", "exclude")).ok === true, "PKP GR posts")
ok(bal("gla_sys_inventory") === 1_110_000 + 1_000_000, "PKP: Persediaan gets DPP only")
ok(bal("gla_sys_vat_in") === 110_000, "PKP: PPN Masukan 110.000")
ok(bal("gla_sys_ap") === 1_110_000 * 2, "PKP: Utang is the full bill")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced")

// Explicit invoice amount different from the lines → PPN share applied proportionally.
const explicit = { ...mk("GRN-P2", "include"), invoiceAmount: 555_000 }
ok(br.postGrToAccountsPayable(explicit).ok === true, "PKP explicit invoice posts")
ok(bal("gla_sys_vat_in") === 110_000 + 55_000, "PPN share of the explicit invoice")

// Reversal mirrors the posted PPN Masukan.
const p1 = mk("GRN-P1", "exclude")
ok(br.reverseGrAccountsPayable(p1).ok === true, "PKP GR reversal")
ok(bal("gla_sys_vat_in") === 55_000 && bal("gla_sys_inventory") === 1_110_000 + 500_000, "reversal credits PPN Masukan and DPP")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced after reversal")

// --- POS: PKP splits PPN Keluaran, refunds reverse proportionally ---
ok(posb.posVatPortion(111_000, { tax: 11_000, total: 111_000 }) === 11_000, "full sale PPN")
ok(posb.posVatPortion(55_500, { tax: 11_000, total: 111_000 }) === 5_500, "partial refund PPN")
const sale = glb.postPosSaleToGl({ saleNo: "S-1", amount: 111_000, paymentKind: "cash", vatAmount: 11_000 })
ok(sale.ok === true && bal("gla_sys_vat_out") === 11_000 && bal("gla_sys_sales") === 100_000, "PKP sale: Penjualan 100.000 + PPN Keluaran 11.000")
const refund = glb.postPosRefundToGl({ saleNo: "S-1", amount: 55_500, paymentKind: "cash", vatAmount: 5_500 })
ok(refund.ok === true && bal("gla_sys_vat_out") === 5_500 && bal("gla_sys_sales") === 50_000, "PKP refund reverses PPN Keluaran")
setPkp(false)
ok(posb.posVatPortion(111_000, { tax: 11_000, total: 111_000 }) === 0, "non-PKP: no PPN Keluaran split")
ok(gl.summarizeLedger(gl.loadGlStore()).isBalanced, "ledger balanced at the end")
console.log(`gr-ppn self-check: ${n} checks passed`)
