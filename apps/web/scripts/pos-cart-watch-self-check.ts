import assert from "node:assert/strict"
import { diffCartAgainstCatalog } from "../src/lib/pos-cart-watch.ts"

let pass = 0
const cat = new Map([
  ["a", { name: "Kopiko", price: 500 }],
  ["b", { name: "Teh Botol", price: 4500 }],
])
const lookup = (id: string) => cat.get(id) ?? null
const r1 = diffCartAgainstCatalog({}, [{ productId: "a", unit: "pcs" }, { productId: "b", unit: "pcs" }], lookup)
assert.equal(r1.removed.length, 0); assert.equal(r1.priceChanges.length, 0); pass++

cat.delete("a")
cat.set("b", { name: "Teh Botol", price: 5000 })
const r2 = diffCartAgainstCatalog(r1.next, [{ productId: "a", unit: "pcs" }, { productId: "b", unit: "pcs" }], lookup)
assert.deepEqual(r2.removed.map((x) => x.name), ["Kopiko"]); pass++
assert.deepEqual(r2.priceChanges.map((x) => [x.from, x.to]), [[4500, 5000]]); pass++

const r3 = diffCartAgainstCatalog(r1.next, [{ productId: "b", unit: "pcs", unitPrice: 4000 }], lookup)
assert.equal(r3.priceChanges.length, 0, "override tidak memicu notifikasi"); pass++

const r4 = diffCartAgainstCatalog({}, [{ productId: "zzz", unit: "pcs" }], lookup)
assert.equal(r4.removed.length, 0, "katalog belum memuat item → jangan buang dari keranjang"); pass++

console.log(`pos-cart-watch self-check: ${pass} lulus`)
