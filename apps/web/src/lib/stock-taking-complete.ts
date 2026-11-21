import { toast } from "sonner"
import { loadInventory, persistInventory } from "@/lib/inventory-store"
import { loadMovementStore, persistMovementStore } from "@/lib/movement-store"
import { postInventoryAdjustmentToGl } from "@/lib/ops-gl-bridge"
import { adjustmentValue } from "@/lib/stock-adjustment"
import {
  completeStockTakingSession,
  lineVariance,
  persistStockTakingStore,
  sessionTotals,
  type StockTakingSession,
  type StockTakingStore,
} from "@/lib/stock-taking-store"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"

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
  // Audit: count differences move Persediaan in the GL at current cost (shrinkage → Selisih Persediaan).
  const valuation = loadValuationStore()
  const value = adjustmentValue(
    result.session.lines.map((l) => ({ itemId: l.itemId, sku: l.sku, quantity: lineVariance(l) })),
    (line) => unitCostFor(valuation, { id: line.itemId, sku: line.sku }),
  )
  const gl = postInventoryAdjustmentToGl({
    ref: `ST ${result.session.id}`,
    valueDelta: value,
    memo: `Stok opname ${result.session.number}`,
  })
  if (!gl.ok) toast.error(tx(`Stock adjusted, but the GL journal failed: ${gl.error}`, `Stok disesuaikan, tetapi jurnal GL gagal: ${gl.error}`))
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
