/**
 * Full reversal of a posted goods receipt (GRN) — counter-entries, never deletions.
 *
 * Order (each step checks its own tag/marker, so running it again after an interruption simply
 * continues): guards → GL Persediaan/Utang mirror → no-bill mirror → DP/payment mirror (+ Kas & Bank)
 * → AP bill voided → stock + moving-average cost → status `reversed`.
 * The caller validates, runs this, and only then commits the returned store.
 */
import { recordAudit, getCurrentActor } from "@/lib/audit-store"
import { purchasePostingBlockedReason } from "@/lib/collection-write-policy"
import { businessDate } from "@/lib/business-day"
import {
  canReverseGrAccountsPayable,
  reverseGrAccountsPayable,
} from "@/lib/gr-ap-bridge"
import {
  grTagNumber,
  loadGrStore,
  markGoodsReceiptReversed,
  persistGrStore,
  reverseGrStockAndCost,
  type GoodsReceipt,
  type GrStore,
} from "@/lib/gr-store"
import { isGlTagPosted } from "@/lib/ops-gl-bridge"

export type GrReversalOutcome =
  | { ok: true; store: GrStore; summary: string[]; stockLines: number; baseUnits: number }
  | { ok: false; error: string; summary: string[] }

/** Guards that must pass before any step runs (no half-done reversal for a known reason). */
export function checkGrReversible(receipt: GoodsReceipt | undefined): { ok: true } | { ok: false; error: string } {
  if (!receipt) return { ok: false, error: "Penerimaan barang tidak ditemukan" }
  if (receipt.status !== "posted") return { ok: false, error: "Hanya penerimaan terposting yang bisa dibalik" }
  if ((receipt.returns ?? []).length > 0) {
    return { ok: false, error: "Penerimaan ini sudah punya retur pembelian — batalkan lewat retur, bukan pembalikan." }
  }
  const blocked = purchasePostingBlockedReason()
  if (blocked) return { ok: false, error: blocked }
  return canReverseGrAccountsPayable(receipt)
}

/**
 * Reverse everything a posted receipt booked: GL (Persediaan/Utang, tanpa tagihan, pembayaran),
 * Kas & Bank, the AP bill (void) and the stock. Returns the updated store (status `reversed`)
 * without saving it — the page commits it.
 */
export function reverseGoodsReceiptFully(
  store: GrStore,
  id: string,
  opts: { reason?: string; by?: string } = {},
): GrReversalOutcome {
  const receipt = store.receipts.find((item) => item.id === id)
  const guard = checkGrReversible(receipt)
  if (!guard.ok || !receipt) return { ok: false, error: guard.ok ? "Penerimaan barang tidak ditemukan" : guard.error, summary: [] }

  const summary: string[] = []
  const money = reverseGrAccountsPayable(receipt, { reason: opts.reason })
  if (!money.ok) {
    return {
      ok: false,
      error: `${money.error} Pembalikan bisa dilanjutkan — jalankan lagi setelah masalahnya beres.`,
      summary: money.done,
    }
  }
  summary.push(...money.done)

  const stock = reverseGrStockAndCost(receipt)
  if (!stock.ok) {
    return {
      ok: false,
      error: `${stock.error} Jurnal & tagihan sudah dibalik; jalankan lagi untuk melanjutkan.`,
      summary,
    }
  }
  if (!stock.alreadyDone) summary.push(`stok dikembalikan (${stock.stockLines} item)`)

  const by = opts.by?.trim() || getCurrentActor().name
  const marked = markGoodsReceiptReversed(store, id, { by, reason: opts.reason })
  if ("error" in marked) return { ok: false, error: marked.error, summary }

  try {
    recordAudit({
      action: "gr-reverse",
      module: "Procurement",
      entity: `GRN ${receipt.number}`,
      details: `Membalik penerimaan ${receipt.number}${opts.reason?.trim() ? ` — ${opts.reason.trim()}` : ""}. ${summary.join("; ") || "Tidak ada efek keuangan."}`,
    })
  } catch {
    /* audit is best-effort */
  }
  return { ok: true, store: marked, summary, stockLines: stock.stockLines, baseUnits: stock.baseUnits }
}

/* ------------------------------------------------------------------ */
/* One-off repair for receipts cancelled before reversals were journaled */
/* ------------------------------------------------------------------ */

function missingReversalTags(receipt: GoodsReceipt): string[] {
  const tagNo = grTagNumber(receipt.number, receipt.revision)
  const pairs: Array<[string, string]> = [
    [`[GRN-AP ${tagNo}]`, `[GRN-AP-REV ${tagNo}]`],
    [`[GRN-NB ${tagNo}]`, `[GRN-NB-REV ${tagNo}]`],
    [`[GRN-PAID ${tagNo}]`, `[GRN-PAID-REV ${tagNo}]`],
  ]
  return pairs.filter(([original, reversal]) => isGlTagPosted(original) && !isGlTagPosted(reversal)).map(([, reversal]) => reversal)
}

/** Cancelled/reversed receipts whose journals still stand without a counter-journal. */
export function listGrsMissingReversal(store: GrStore = loadGrStore()): GoodsReceipt[] {
  return store.receipts.filter(
    (receipt) => (receipt.status === "cancelled" || receipt.status === "reversed") && missingReversalTags(receipt).length > 0,
  )
}

export type GrReversalRepairResult = {
  repaired: string[]
  failed: Array<{ number: string; error: string }>
}

/**
 * Post the missing counter-journals for older cancelled receipts (money side only — the stock of
 * those receipts was already reversed by the old flow) and mark them `reversed`. Idempotent.
 */
export function repairCancelledGrReversals(): GrReversalRepairResult {
  const store = loadGrStore()
  const repaired: string[] = []
  const failed: GrReversalRepairResult["failed"] = []
  const done = new Set<string>()
  for (const receipt of listGrsMissingReversal(store)) {
    const date = businessDate(new Date(receipt.updatedAt))
    const out = reverseGrAccountsPayable(receipt, { date, reason: "perbaikan data lama" })
    if (!out.ok) {
      failed.push({ number: receipt.number, error: out.error })
      continue
    }
    repaired.push(receipt.number)
    done.add(receipt.id)
  }
  if (done.size > 0) {
    const at = new Date().toISOString()
    persistGrStore({
      receipts: store.receipts.map((item) =>
        done.has(item.id) && item.status === "cancelled"
          ? { ...item, status: "reversed" as const, reversedAt: item.updatedAt, reversedBy: "Perbaikan data lama", reversalReason: "Jurnal pembalik diposting oleh Cek & Perbaiki", updatedAt: at }
          : item,
      ),
    })
    try {
      recordAudit({
        action: "gr-reverse-repair",
        module: "Procurement",
        entity: `GRN ${repaired.join(", ")}`,
        details: `Cek & Perbaiki memposting jurnal pembalik untuk ${repaired.length} penerimaan lama yang dibatalkan.`,
      })
    } catch {
      /* best-effort */
    }
  }
  return { repaired, failed }
}
