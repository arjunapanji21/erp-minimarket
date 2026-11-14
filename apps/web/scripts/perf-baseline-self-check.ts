/**
 * Fase 0 — baseline / guardrail performa (tanpa browser).
 * Jalankan: node scripts/perf-baseline-self-check.ts
 *
 * Memastikan jalur produksi SQLite, mengukur search katalog, dan mendokumentasikan
 * threshold yang dipakai Fase 1+ (POS countAll deferred).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildCatalogIndex,
  countCatalogMatches,
  searchCatalog,
} from "../src/lib/pos-catalog-index.ts"

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..")
let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n++
  console.log("  ✓", name)
}

ok("client.config.json backend = nest-sqlite (bukan nest-postgres)", () => {
  const cfg = JSON.parse(readFileSync(join(root, "client.config.json"), "utf8")) as {
    backend?: string
  }
  assert.equal(cfg.backend, "nest-sqlite")
})

ok("Tauri sidecar memaksa DATABASE_KIND=sqlite", () => {
  const lib = readFileSync(join(root, "apps/web/src-tauri/src/lib.rs"), "utf8")
  assert.match(lib, /\.env\("DATABASE_KIND",\s*"sqlite"\)/)
})

ok("DEPLOYMENT.md melarang postgres di toko offline", () => {
  const doc = readFileSync(join(root, "DEPLOYMENT.md"), "utf8")
  assert.match(doc, /DATABASE_KIND/)
  assert.match(doc, /postgres/)
})

ok("master kategori di-cache per isi localStorage (guardrail: 25k SKU = 3 dtk tanpa cache)", () => {
  const src = readFileSync(join(root, "apps/web/src/lib/category-master-store.ts"), "utf8")
  assert.match(src, /groupsCache\.raw === raw/)
  assert.match(src, /categoriesCache\.raw === raw && categoriesCache\.groupsRaw === groupsRaw/)
})

const brands = ["Indomie", "Aqua", "Teh Botol", "Ultra", "Chitato"]
const items = Array.from({ length: 20_000 }, (_, i) => ({
  id: `itm-${i}`,
  name: `${brands[i % 5]} Varian ${i}`,
  sku: `SKU-${String(i).padStart(6, "0")}`,
  barcode: `899${1000000000 + i}`,
  category: ["food", "beverages"][i % 2]!,
}))
const index = buildCatalogIndex(items)

let t = performance.now()
for (let k = 0; k < 40; k++) {
  searchCatalog(index, ["aqua", "sku-01", "teh botol 19", "8991000"][k % 4]!, "all", {
    limit: 60,
    countAll: true,
  })
}
const perCountAll = (performance.now() - t) / 40

t = performance.now()
for (let k = 0; k < 40; k++) {
  searchCatalog(index, ["aqua", "sku-01", "teh botol 19", "8991000"][k % 4]!, "all", {
    limit: 60,
    countAll: false,
  })
}
const perFast = (performance.now() - t) / 40

t = performance.now()
for (let k = 0; k < 10; k++) {
  countCatalogMatches(index, ["aqua", "sku-01"][k % 2]!, "all")
}
const perCount = (performance.now() - t) / 10

ok(
  `search countAll:false lebih cepat dari countAll:true (fast ${perFast.toFixed(2)} ms vs full ${perCountAll.toFixed(2)} ms)`,
  () => {
    assert.ok(perFast < 20, `fast path terlalu lambat: ${perFast} ms`)
    // Full scan boleh lebih lambat; pastikan fast path menang (atau hampir sama di mesin cepat).
    assert.ok(
      perFast <= perCountAll * 1.05,
      `expected fast <= full; got fast=${perFast} full=${perCountAll}`,
    )
  },
)

ok(`countCatalogMatches idle-path < 25 ms @20k (${perCount.toFixed(1)} ms)`, () => {
  assert.ok(perCount < 25)
})

ok("countCatalogMatches cocok dengan search countAll:true", () => {
  const q = "indomie"
  const full = searchCatalog(index, q, "all", { limit: 60, countAll: true })
  assert.equal(countCatalogMatches(index, q, "all"), full.total)
  const capped = searchCatalog(index, q, "all", { limit: 60, countAll: false })
  assert.equal(capped.items.length, 60)
  assert.ok(capped.total > capped.items.length, "hasMore sentinel via total > items")
})

console.log(`perf-baseline self-check: ${n} lulus`)
console.log(
  `  baseline numbers — fast/keystroke≈${perFast.toFixed(2)}ms · countAll≈${perCountAll.toFixed(2)}ms · countMatches≈${perCount.toFixed(2)}ms`,
)
