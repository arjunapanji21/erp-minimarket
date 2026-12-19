import { toast } from "sonner"
import { loadInventory, persistInventory } from "@/lib/inventory-store"
import { loadMovementStore, persistMovementStore } from "@/lib/movement-store"
import { flushFifoJournals, queueFifoJournal } from "@/lib/fifo-cost-client"
import { businessDate } from "@/lib/business-day"
import { postingBlockedReason, refreshSessionFromMaster } from "@/lib/stock-count-queue"
import {
  completeStockTakingSession,
  loadStockTakingStore,
  persistStockTakingStore,
  sessionTotals,
  type StockTakingSession,
  type StockTakingStore,
} from "@/lib/stock-taking-store"

type Tx = (en: string, id: string) => string

/**
 * Before posting: every count of the session must have reached the master, then the session is
 * reloaded from the master so the posted lines are exactly what the master holds (counts from
 * other phones included). Returns the fresh store, or null (with a toast) when posting must wait.
 */
export async function loadStockTakingForPosting(id: string, tx: Tx): Promise<StockTakingStore | null> {
  const blocked = postingBlockedReason(id)
  if (blocked) { toast.error(blocked); return null }
  try {
    const row = await refreshSessionFromMaster(id)
    if (!row) { toast.error(tx("Session not found on the master", "Sesi tidak ditemukan di master")); return null }
  } catch {
    toast.error(tx(
      "Could not load the latest session from the master — check the connection and try again",
      "Tidak bisa memuat sesi terbaru dari master — periksa koneksi lalu coba lagi",
    ))
    return null
  }
  // Counts may have been added while the session was loading.
  const late = postingBlockedReason(id)
  if (late) { toast.error(late); return null }
  return loadStockTakingStore()
}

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
  const pending = postingBlockedReason(id)
  if (pending) { toast.error(pending); return null }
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
