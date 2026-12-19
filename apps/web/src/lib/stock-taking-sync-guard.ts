import type { SyncOp, SyncRow } from "@/lib/collection-sync-plan"

/**
 * Pengaman sinkron koleksi untuk `stock_taking`: hitungan berjalan hanya lewat event
 * (`stock-count-queue.ts`), jadi sinkron koleksi tidak boleh menulis ulang `lines` sesi yang
 * sudah dihitung — salinan lokal bisa basi dibanding hitungan perangkat lain di master.
 *
 * - update: `lines` dibuang dari patch bila status sesi bukan "draft" (draft tetap boleh).
 *   Patch yang tinggal kosong dibuang seluruhnya.
 * - create: `lines` kosong dibuang (kirim ulang create untuk id yang sudah ada di master tidak
 *   boleh mengosongkan hitungan); `lines` berisi tetap dikirim (baris belum ada di master).
 */
export function guardStockTakingOps(collection: string, ops: SyncOp[], rowsById: ReadonlyMap<string, SyncRow>): SyncOp[] {
  if (collection !== "stock_taking") return ops
  const out: SyncOp[] = []
  for (const op of ops) {
    if (op.kind === "update" && "lines" in op.patch) {
      const status = rowsById.get(op.id)?.status
      if (status !== "draft") {
        const { lines: _lines, ...patch } = op.patch
        if (Object.keys(patch).length === 0) continue
        out.push({ kind: "update", id: op.id, patch })
        continue
      }
    } else if (op.kind === "create" && Array.isArray(op.row.lines) && op.row.lines.length === 0) {
      const { lines: _lines, ...row } = op.row
      out.push({ kind: "create", row: row as SyncRow })
      continue
    }
    out.push(op)
  }
  return out
}
