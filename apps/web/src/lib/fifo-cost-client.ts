/**
 * Owner policy (#253 follow-up): Persediaan / HPP journals of back-office stock movements (SO
 * delivery, stock count, manual adjustment) are booked at the FIFO actual cost computed by the
 * master, never at the moving-average helper in `valuation-store`.
 *
 * Flow: the page records its movements as before, then queues one journal here. `flushFifoJournals`
 * sends the movement rows to the master (`POST /pos/stock/fifo-apply`, applied once — the same
 * idempotent ledger as the sync push), receives the value each movement moved through the FIFO
 * layers and posts the journal with the existing tag (`[SO-COGS …]` / `[STOCK-ADJ …]`), so a retry
 * never doubles it. When the master is unreachable the entry stays queued and is retried by the POS
 * auto-sync tick; nothing is booked at an estimated cost.
 */
import {
  postFifoDeficitCorrectionToGl,
  postInventoryAdjustmentToGl,
  postSalesOrderCogsToGl,
} from "@/lib/ops-gl-bridge"
import type { StockMovement } from "@/lib/movement-store"

export const FIFO_JOURNAL_QUEUE_KEY = "starter.finance.fifo-journal-queue"

export type FifoJournalEntry =
  | {
      kind: "so-cogs"
      id: string
      orderId: string
      orderNumber: string
      date: string
      movements: StockMovement[]
    }
  | {
      kind: "stock-adj"
      id: string
      ref: string
      memo: string
      date: string
      movements: StockMovement[]
    }
  | {
      /**
       * B4: a goods receipt that fills negative stock. The master re-costs the units sold below
       * zero at this receipt's actual cost; the difference is posted as a NEW journal.
       */
      kind: "deficit-correction"
      id: string
      ref: string
      date: string
      movements: StockMovement[]
    }

export type FifoApplyResult = {
  id: string
  status: string
  value: number | null
  /** B4: actual − booked cost of units that filled negative stock (receipts only). */
  deficitCorrection?: number
}
export type FifoApplier = (movements: StockMovement[]) => Promise<FifoApplyResult[]>

function loadQueue(): FifoJournalEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(FIFO_JOURNAL_QUEUE_KEY) ?? "[]") as FifoJournalEntry[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveQueue(items: FifoJournalEntry[]): void {
  try {
    localStorage.setItem(FIFO_JOURNAL_QUEUE_KEY, JSON.stringify(items))
  } catch {
    /* quota: the movements themselves still reach the master through sync */
  }
}

export function pendingFifoJournalCount(): number {
  return loadQueue().length
}

/** Queue a journal for movements just recorded (idempotent per entry id). */
export function queueFifoJournal(entry: FifoJournalEntry): void {
  if (entry.movements.length === 0) return
  const queue = loadQueue().filter((e) => e.id !== entry.id)
  saveQueue([...queue, entry])
}

async function masterApplier(movements: StockMovement[]): Promise<FifoApplyResult[]> {
  const { applyFifoMovementsOnMaster } = await import("@/lib/pos-master-sync")
  return applyFifoMovementsOnMaster(movements)
}

let applier: FifoApplier = masterApplier

/** Tests: replace the master call. */
export function setFifoApplier(next: FifoApplier | null): void {
  applier = next ?? masterApplier
}

/**
 * Sum of the FIFO values for the entry's movements, or null while any movement has no final value
 * yet (master unreachable / movement not applied).
 */
export function fifoEntryValue(entry: FifoJournalEntry, results: FifoApplyResult[]): number | null {
  const byId = new Map(results.map((r) => [r.id, r]))
  let total = 0
  for (const m of entry.movements) {
    const r = byId.get(m.id)
    if (!r || r.value === null || !Number.isFinite(r.value)) return null
    total += entry.kind === "deficit-correction" ? Number(r.deficitCorrection) || 0 : r.value
  }
  return Math.round(total * 100) / 100
}

function postEntry(entry: FifoJournalEntry, value: number): { ok: true } | { ok: false; error: string } {
  if (entry.kind === "so-cogs") {
    // Goods out: the value is negative (Persediaan down) → COGS = −value.
    const r = postSalesOrderCogsToGl({
      orderId: entry.orderId,
      orderNumber: entry.orderNumber,
      amount: Math.max(0, -value),
      date: entry.date,
    })
    return r.ok ? { ok: true } : r
  }
  if (entry.kind === "deficit-correction") {
    const r = postFifoDeficitCorrectionToGl({ ref: entry.ref, key: entry.movements[0]?.id, amount: value, date: entry.date })
    return r.ok ? { ok: true } : r
  }
  const r = postInventoryAdjustmentToGl({ ref: entry.ref, valueDelta: value, memo: entry.memo, date: entry.date })
  return r.ok ? { ok: true } : r
}

let running: Promise<{ posted: number; pending: number; errors: string[] }> | null = null

/** Post every queued journal whose FIFO cost the master has confirmed. Safe to call repeatedly. */
export function flushFifoJournals(): Promise<{ posted: number; pending: number; errors: string[] }> {
  if (running) return running
  running = (async () => {
    let posted = 0
    const errors: string[] = []
    for (const entry of loadQueue()) {
      let results: FifoApplyResult[]
      try {
        results = await applier(entry.movements)
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error))
        break // master unreachable: keep the rest for the next tick
      }
      const value = fifoEntryValue(entry, results)
      if (value === null) continue
      const r = postEntry(entry, value)
      if (!r.ok) {
        errors.push(r.error)
        continue
      }
      posted += 1
      saveQueue(loadQueue().filter((e) => e.id !== entry.id))
    }
    return { posted, pending: loadQueue().length, errors }
  })().finally(() => {
    running = null
  })
  return running
}
