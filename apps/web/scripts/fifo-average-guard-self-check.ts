// Owner policy guard (#253): the moving-average HPP is a UI helper only. No journal line, stock
// value or COGS amount may read it. Static scan of the posting paths + behavioural checks.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/fifo-average-guard-self-check.ts
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, "..")
const api = join(here, "..", "..", "..", "backends", "api")
const read = (p: string) => readFileSync(p, "utf8")

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

/** Average-cost helpers that must never appear in a posting path. */
const AVERAGE = [/\bunitCostFor\s*\(/, /\bmovingAverageCost\b/, /\bunwindMovingAverageCost\b/, /\baverageCostForUnit\b/, /\.costs\s*\[/, /\bloadValuationStore\s*\(\)\.costs\b/]

function body(src: string, start: RegExp): string {
  const m = start.exec(src)
  assert.ok(m, `marker not found: ${start}`)
  const from = m.index
  let depth = 0
  let opened = false
  for (let i = src.indexOf("{", from + m[0].length - 1); i < src.length; i += 1) {
    if (src[i] === "{") { depth += 1; opened = true }
    else if (src[i] === "}") { depth -= 1; if (opened && depth === 0) return src.slice(from, i + 1) }
  }
  return src.slice(from)
}

function clean(label: string, code: string) {
  for (const re of AVERAGE) ok(!re.test(code), `${label} must not use the average helper (${re})`)
}

// ---- web posting modules (whole files)
for (const file of [
  "src/lib/ops-gl-bridge.ts",
  "src/lib/pos-finance-bridge.ts",
  "src/lib/pos-cogs.ts",
  "src/lib/fifo-cost-client.ts",
  "src/lib/sales-order-store.ts",
  "src/lib/stock-taking-complete.ts",
  "src/lib/gr-ap-bridge.ts",
  "src/lib/cash-bank-posting.ts",
]) clean(file, read(join(web, file)))

// ---- posting functions inside UI / mixed files
clean("inventory-page onConfirmAdjust", body(read(join(web, "src/pages/inventory-page.tsx")), /function onConfirmAdjust\(/))
const valuationStore = read(join(web, "src/lib/valuation-store.ts"))
clean("valuation-store buildValuationRows (stock value)", body(valuationStore, /export function buildValuationRows\(/))
ok(/stockUnitCostFor\(store, item\)/.test(body(valuationStore, /export function buildValuationRows\(/)), "stock value rows read the FIFO cost")
const posPage = read(join(web, "src/pages/pos-page.tsx"))
ok(!/unitCost\s*[,:]/.test(body(posPage, /lines: cartDetails\.map\(\(l\) => \{/)), "POS sale lines carry no client cost (master stamps FIFO)")

// ---- master: FIFO module and sale costing never read the average (vc_ / legacy costs)
const fifoTs = read(join(api, "src/inventory/fifo.ts"))
ok(!/vc_|runningCosts|baseCostFor/.test(fifoTs.replace(/\/\*[\s\S]*?\*\//g, "")), "fifo.ts has no average source")
const posService = read(join(api, "src/pos/pos.service.ts"))
const submit = body(posService, /private async submitSaleLocked\(/)
ok(!/runningCosts\(|baseCostFor\(|recordedCost\(|saleLineUnitCost\(/.test(submit), "live POS sale is costed from FIFO draws only")
ok(/withFifoCost\(/.test(submit), "live POS sale uses withFifoCost")
ok(!/runningCosts\(|baseCostFor\(/.test(body(posService, /private async fifoApplyEffect\(/).replace(/recordedCost\(input\.item\)/g, "")), "FIFO effect: recorded cost only as the surplus/no-history fallback")

// ---- behaviour: a POS COGS journal uses the FIFO line cost even when the average differs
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

const val = await import("../src/lib/valuation-store.ts")
const posb = await import("../src/lib/pos-finance-bridge.ts")
const gl = await import("../src/lib/gl-store.ts")
const guard = await import("../src/lib/price-cost-guard.ts")

val.persistValuationCostPatch({ "item-g": 50 }) // average helper
const sale: any = {
  id: "sale-g", saleNo: "G-0001", registerCode: "K1", shiftId: null, cashierUsername: "k", cashierName: "K",
  completedAt: "2026-11-20T10:00:00+07:00", itemCount: 6, subtotal: 120, discount: 0, tax: 0, total: 120,
  paymentMethod: "cash", tendered: 120, change: 0, paymentReference: null, status: "completed", costMethod: "fifo",
  lines: [{ productId: "item-g", inventoryId: "item-g", name: "G", sku: "G", unit: "pcs", quantity: 6, unitPrice: 20, lineTotal: 120, unitCost: 56 / 6, costTotal: 56 }],
}
const res = posb.reconcilePosSaleToLedger(sale)
ok(res.ok === true, "POS sale reconciled")
const cogs = gl.loadGlStore().journals.find((j) => (j.memo ?? "").includes("[POS-COGS G-0001]"))
const amounts = (cogs?.lines ?? []).map((l) => Math.max(l.debit, l.credit))
ok(amounts.length === 2 && amounts.every((a) => a === 56), `POS COGS = FIFO 56 (got ${amounts})`)
ok(!gl.loadGlStore().journals.some((j) => j.lines.some((l) => l.debit === 300 || l.credit === 300)), "no journal line at the average (6 × 50)")

// Stock value: FIFO summary wins over the average.
const store = { ...val.loadValuationStore(), fifo: { "item-g": { qty: 4, value: 44, lastCost: 12 } } }
const rows = val.buildValuationRows([{ id: "item-g", sku: "G", name: "G", unit: "pcs", quantity: 4, status: "in_stock", category: "x" } as any], store)
ok(rows[0].totalValue === 44 && rows[0].unitCost === 11, `stock value = FIFO 44, not 4 × 50 (got ${rows[0].totalValue})`)

// Below-average warning: warning only, average per selling unit.
ok(guard.averageCostForUnit(50, 12) === 600, "average per selling unit (× factor)")
ok(guard.isBelowAverageCost(45, 50) && !guard.isBelowAverageCost(50, 50) && !guard.isBelowAverageCost(45, 0), "below-average detection")
ok(typeof guard.belowAverageCostWarning(45, 50) === "string" && guard.belowAverageCostWarning(60, 50) === null, "warning text only when below")

console.log(`fifo-average-guard self-check: ${n} checks passed`)
