// Self-check 2f: indeks katalog POS untuk 20k item. Jalankan: node scripts/pos-catalog-self-check.ts
import assert from "node:assert/strict"
import { buildCatalogIndex, findByCode, searchCatalog } from "../src/lib/pos-catalog-index.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }
const brands = ["Indomie", "Aqua", "Teh Botol", "Ultra", "Chitato"]
const items = Array.from({ length: 20000 }, (_, i) => ({
  id: `itm-${i}`,
  name: `${brands[i % 5]} Varian ${i}`,
  sku: `SKU-${String(i).padStart(6, "0")}`,
  barcode: `899${1000000000 + i}`,
  category: ["food", "beverages"][i % 2],
}))

let t = performance.now()
const index = buildCatalogIndex(items)
const buildMs = performance.now() - t
ok(`bangun indeks 20k item < 150 ms (${buildMs.toFixed(0)} ms)`, () => assert.ok(buildMs < 150))
ok("scan barcode & SKU persis (O(1), tidak peka huruf besar)", () => {
  assert.equal(findByCode(index, "8991000012345")?.id, "itm-12345")
  assert.equal(findByCode(index, " sku-012345 ")?.id, "itm-12345")
  assert.equal(findByCode(index, "TIDAK-ADA"), undefined)
})
ok("cari banyak kata (nama + nomor) + kategori", () => {
  const r = searchCatalog(index, "indomie 1234", "all", { limit: 60, countAll: true })
  assert.ok(r.items.every((p) => p.name.toLowerCase().includes("indomie") && p.name.includes("1234")))
  assert.ok(r.total >= 1)
  const bev = searchCatalog(index, "", "beverages", { limit: 60, countAll: true })
  assert.equal(bev.total, 10000)
  assert.equal(bev.items.length, 60)
})
t = performance.now()
for (let k = 0; k < 20; k++) searchCatalog(index, ["aqua", "sku-01", "teh botol 19", "8991000"][k % 4], "all", { limit: 60, countAll: true })
const per = (performance.now() - t) / 20
ok(`cari 20k item (dengan total) < 20 ms per ketikan (${per.toFixed(1)} ms)`, () => assert.ok(per < 20))
console.log(`pos-catalog self-check: ${n} lulus`)
