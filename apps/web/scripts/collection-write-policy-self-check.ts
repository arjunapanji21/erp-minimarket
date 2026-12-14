// Self-check: purchasing from any cashier PC login (mirror of backends/api collection-policy).
// Jalankan: node --import ./scripts/register-alias.mjs scripts/collection-write-policy-self-check.ts
import assert from "node:assert/strict"
import { opAllowedForScope, purchaseBlockedReasonFor, pushScopeFor } from "../src/lib/collection-write-policy.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const kasir = { slave: true, manager: false }
const manager = { slave: true, manager: true }

ok("kasir di PC slave: mutasi stok dikirim (tidak di-drop)", () => {
  assert.equal(pushScopeFor("stock_movements", kasir), "all")
})
ok("pembelian (PO/GR) di PC kasir: hanya Admin/Pemilik/Manager", () => {
  for (const c of ["goods_receipts", "purchase_orders", "vendors", "ap", "gl"]) {
    assert.equal(pushScopeFor(c, kasir), "none", c)
    assert.equal(pushScopeFor(c, manager), "all", c)
  }
  assert.match(purchaseBlockedReasonFor(kasir) ?? "", /Admin, Pemilik, atau Manager/)
  assert.equal(purchaseBlockedReasonFor(manager), null)
  assert.equal(purchaseBlockedReasonFor({ slave: false, manager: false }), null)
})
ok("kasir: item hanya sebagai item baru (ubah item/harga tetap manager)", () => {
  assert.equal(pushScopeFor("inventory", kasir), "insert-only")
  const ctx = { ...kasir, collection: "inventory" }
  assert.equal(opAllowedForScope({ kind: "create" }, "insert-only", ctx), true)
  assert.equal(opAllowedForScope({ kind: "update", patch: { sellPrice: 1 } }, "insert-only", ctx), false)
  assert.equal(opAllowedForScope({ kind: "remove" }, "insert-only", ctx), false)
})
ok("kasir: hapus / soft-delete mutasi stok tetap ditahan (tidak dikirim)", () => {
  const ctx = { ...kasir, collection: "stock_movements" }
  assert.equal(opAllowedForScope({ kind: "update", patch: { quantity: 2 } }, "all", ctx), true)
  assert.equal(opAllowedForScope({ kind: "update", patch: { deletedAt: "2026-12-13T00:00:00Z" } }, "all", ctx), false)
  assert.equal(opAllowedForScope({ kind: "remove" }, "all", ctx), false)
})
ok("tulisan lain yang dilindungi tidak berubah", () => {
  for (const c of ["gl", "ap", "cash_bank", "promos", "vendors"]) assert.equal(pushScopeFor(c, kasir), "none", c)
  for (const c of ["auth_accounts", "company_profile", "pos_sales"]) assert.equal(pushScopeFor(c, manager), "none", c)
  assert.equal(pushScopeFor("members", kasir), "all")
  assert.equal(pushScopeFor("inventory", manager), "all")
  assert.equal(pushScopeFor("gl", { slave: false, manager: false }), "all")
})
ok("manager di slave: hapus tetap dikirim seperti sebelumnya", () => {
  assert.equal(opAllowedForScope({ kind: "remove" }, "all", { ...manager, collection: "stock_movements" }), true)
})
ok("hapus item dari PC kasir (login apa pun) ditahan — master menolak seluruh batch", () => {
  const ctx = { ...manager, collection: "inventory" }
  assert.equal(opAllowedForScope({ kind: "remove" }, "all", ctx), false)
  assert.equal(opAllowedForScope({ kind: "update", patch: { deletedAt: "2026-12-14T00:00:00Z" } }, "all", ctx), false)
  assert.equal(opAllowedForScope({ kind: "create" }, "all", ctx), true, "item baru tetap dikirim")
  assert.equal(opAllowedForScope({ kind: "update", patch: { sellPrice: 2 } }, "all", ctx), true)
  assert.equal(opAllowedForScope({ kind: "remove" }, "all", { slave: false, manager: false, collection: "inventory" }), true, "master")
})

console.log(`collection-write-policy self-check: ${n} lulus`)
