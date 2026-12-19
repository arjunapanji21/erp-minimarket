// AUDIT PROBE S1 (not registered in `test`): does the sale→finance reconcile post again when the local
// Kas & Bank / GL caches (or their "already posted" indexes) are empty?
// Jalankan: node --import ./scripts/register-alias.mjs scripts/audit-s1-reconcile-probe.ts
// Each scenario runs in a fresh child process (module-level caches reset, like an app restart);
// localStorage is carried between phases through a JSON file in os.tmpdir().
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const CASH = "starter.finance.cash-banks"
const GL = "starter.finance.gl"
const CASH_INDEX = "starter.finance.cash-posted-needles"
const GL_INDEX = "starter.finance.gl-posted-tags"

const SALE: any = {
  id: "s1", saleNo: "S1-0001", registerCode: "R1", shiftId: null, cashierUsername: "k", cashierName: "K",
  completedAt: "2026-11-05T10:00:00+07:00", lines: [], itemCount: 1, subtotal: 40_000, discount: 0, tax: 0,
  total: 40_000, paymentMethod: "cash", tendered: 40_000, change: 0, paymentReference: null, status: "completed",
}

function installShims(mem: Map<string, string>) {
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
}

/** `remove` deletes the key; `emptyRows` keeps the accounts but empties movements/journals (partial hydrate). */
type Mutation = { name: string; remove: string[]; emptyRows?: string[] }
const SCENARIOS: Mutation[] = [
  { name: "A. control: nothing cleared", remove: [] },
  { name: "B. cash_bank store cleared, indexes kept", remove: [CASH] },
  { name: "C. gl store cleared, indexes kept", remove: [GL] },
  { name: "D. cash_bank store + its index cleared (cold cache)", remove: [CASH, CASH_INDEX] },
  { name: "E. gl store + its tag index cleared (cold cache)", remove: [GL, GL_INDEX] },
  { name: "F. both stores + both indexes cleared", remove: [CASH, GL, CASH_INDEX, GL_INDEX] },
  { name: "G. only the indexes cleared (stores intact)", remove: [CASH_INDEX, GL_INDEX] },
  { name: "H. cash movements empty (accounts kept), index kept", remove: [], emptyRows: [CASH] },
  { name: "I. cash movements empty (accounts kept) + index cleared", remove: [CASH_INDEX], emptyRows: [CASH] },
  { name: "J. gl journals empty (accounts kept) + tag index cleared", remove: [GL_INDEX], emptyRows: [GL] },
  { name: "K. both movements/journals empty + both indexes cleared", remove: [CASH_INDEX, GL_INDEX], emptyRows: [CASH, GL] },
]

async function child(mode: string, file: string, removeCsv: string, emptyCsv: string) {
  const mem = new Map<string, string>(Object.entries(JSON.parse(readFileSync(file, "utf8") || "{}")))
  installShims(mem)
  let reconcileError = ""
  const posb = await import("../src/lib/pos-finance-bridge.ts")
  const cb = await import("../src/lib/cash-bank-store.ts")
  const gl = await import("../src/lib/gl-store.ts")
  if (mode === "seed") {
    const account = posb.ensurePosDrawerAccount()
    const r = posb.postPosSaleToLedger({ accountId: account.id, amount: 40_000, saleNo: SALE.saleNo, paymentLabel: "Tunai", sale: SALE })
    if (!r.ok) throw new Error(r.error)
  } else {
    for (const key of removeCsv.split(",").filter(Boolean)) mem.delete(key)
    for (const key of emptyCsv.split(",").filter(Boolean)) {
      const parsed = JSON.parse(mem.get(key) ?? "{}")
      if (key === CASH) parsed.movements = []
      else parsed.journals = []
      mem.set(key, JSON.stringify(parsed))
    }
    const r = posb.reconcilePosSaleToLedger(SALE)
    if (!r.ok) reconcileError = r.error
  }
  const deposits = cb.loadCashBankStore().movements.filter((m) => m.memo.includes(`POS penjualan ${SALE.saleNo}`)).length
  const journals = gl.loadGlStore().journals.filter((j) => (j.memo ?? "").includes(`[POS-SALE ${SALE.saleNo}]`)).length
  writeFileSync(file, JSON.stringify(Object.fromEntries(mem)))
  console.log(JSON.stringify({ deposits, journals, error: reconcileError }))
}

function run(mode: string, file: string, remove: string[] = [], emptyRows: string[] = []) {
  const here = fileURLToPath(import.meta.url)
  const out = spawnSync(process.execPath, ["--import", "./scripts/register-alias.mjs", here, "--child", mode, file, remove.join(","), emptyRows.join(",")], { encoding: "utf8", cwd: join(here, "..", "..") })
  if (out.status !== 0) throw new Error(`child ${mode} failed: ${out.stderr.slice(-400)}`)
  return JSON.parse(out.stdout.trim().split("\n").pop() ?? "{}") as { deposits: number; journals: number; error?: string }
}

if (process.argv[2] === "--child") {
  await child(process.argv[3]!, process.argv[4]!, process.argv[5] ?? "", process.argv[6] ?? "")
} else {
  const dir = mkdtempSync(join(tmpdir(), "s1-probe-"))
  const base = join(dir, "base.json")
  writeFileSync(base, "{}")
  const seeded = run("seed", base)
  console.log(`seed (live post): deposits=${seeded.deposits} journals=${seeded.journals}`)
  const seedState = readFileSync(base, "utf8")
  console.log("scenario".padEnd(58), "deposits(after)", "journals(after)", "verdict")
  for (const sc of SCENARIOS) {
    const f = join(dir, "run.json")
    writeFileSync(f, seedState)
    const after = run("reconcile", f, sc.remove, sc.emptyRows)
    const storeCleared = [...sc.remove, ...(sc.emptyRows ?? [])].some((k) => k === CASH || k === GL)
    // With an emptied store a count of 1 is a re-creation, not a duplicate: the duplicate arises only when
    // the pre-existing rows are still on the master/server (hydration/sync later unions both copies).
    const verdict =
      after.error ? `reconcile FAILED: ${after.error}`
      : after.deposits > 1 || after.journals > 1 ? "DUPLICATE (local)"
      : after.deposits === 0 || after.journals === 0 ? "MISSING (reconcile skipped, record not restored)"
      : storeCleared && (sc.remove.includes(CASH_INDEX) || sc.remove.includes(GL_INDEX)) ? "RE-POSTED (new row ids; duplicates server copy if it still exists)"
      : "ok"
    console.log(sc.name.padEnd(58), String(after.deposits).padEnd(15), String(after.journals).padEnd(15), verdict)
  }
}
