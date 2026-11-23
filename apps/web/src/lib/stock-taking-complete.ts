import { toast } from "sonner"
import { loadInventory, persistInventory } from "@/lib/inventory-store"
import { loadMovementStore, persistMovementStore } from "@/lib/movement-store"
import { flushFifoJournals, queueFifoJournal } from "@/lib/fifo-cost-client"
import { businessDate } from "@/lib/business-day"
import {
  completeStockTakingSession,
  persistStockTakingStore,
  sessionTotals,
  type StockTakingSession,
  type StockTakingStore,
} from "@/lib/stock-taking-store"

type Tx = (en: string, id: string) => string

/**
 * Post a counting session: adjust global inventory, book movement ledger
 * adjustments, and post the GL inventory adjustment. Shared by the session
 * list (row action) and the dedicated count page so both stay identical.
 */
export function completeAndPostStockTaking(
  store: StockTakingStore,
  id: string,
  tx: Tx,
): { store: StockTakingStore; session: StockTakingSession } | null {
  const freshInventory = loadInventory()
  const freshMovements = loadMovementStore()
  const result = completeStockTakingSession(store, id, freshInventory, freshMovements)
  if ("error" in result) { toast.error(result.error); return null }
  const countedIds = (store.sessions.find((s) => s.id === id)?.lines ?? []).map((l) => l.itemId)
  if (!persistInventory(result.inventory, { dirtyIds: countedIds })) { toast.error(tx("Could not update inventory — storage may be full", "Gagal memperbarui persediaan — penyimpanan mungkin penuh")); return null }
  persistMovementStore(result.movements)
  if (!persistStockTakingStore(result.stockTaking, { upsertIds: [id] })) {
    toast.error(tx("Session saved locally but storage may be full", "Sesi tersimpan lokal tetapi penyimpanan mungkin penuh"))
  }
  // Audit: count differences move Persediaan in the GL (shrinkage → Selisih Persediaan) at FIFO
  // cost from the master: shortage draws the oldest layers, surplus is valued at the latest
  // purchase cost. Never the moving-average helper.
  const before = new Set(freshMovements.movements.map((m) => m.id))
  const sessionMovements = result.movements.movements.filter(
    (m) => !before.has(m.id) && m.type === "adjustment" && m.transferId === result.session.id,
  )
  queueFifoJournal({
    kind: "stock-adj",
    id: `st-${result.session.id}`,
    ref: `ST ${result.session.id}`,
    memo: `Stok opname ${result.session.number}`,
    date: businessDate(new Date()),
    movements: sessionMovements,
  })
  void flushFifoJournals().then((r) => {
    if (r.errors.length > 0) {
      toast.message(
        tx(
          "Stock adjusted. The GL journal will be posted once the master confirms the FIFO cost.",
          "Stok disesuaikan. Jurnal GL diposting setelah master mengonfirmasi HPP FIFO.",
        ),
      )
    }
  })
  const totals = sessionTotals(result.session)
  toast.success(
    totals.varianceLines > 0
      ? tx(
          `Selesai — stok disesuaikan pada ${totals.varianceLines} baris selisih`,
          `Selesai — persediaan disesuaikan pada ${totals.varianceLines} baris selisih`,
        )
      : tx("Completed — counts matched system quantities", "Selesai — hitungan sesuai qty sistem"),
  )
  return { store: result.stockTaking, session: result.session }
}
