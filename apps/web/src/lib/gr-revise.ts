/**
 * "Ubah GRN": revise a posted goods receipt without reversing and re-entering everything.
 *
 * A revision = full reversal of the current revision (same counter-entries as a cancellation, tagged
 * with that revision) + posting of the new content as revision n+1 (tags `[GRN-AP n#r2]` …). The
 * document stays ONE document (same id and number); `revisions[]` keeps what each older revision
 * held, who changed it, when and why. Every step is idempotent, so a revision interrupted halfway
 * continues when the same save is repeated.
 *
 * Rejected alternative: posting only the difference. It is a smaller journal, but FIFO layers are
 * per receipt line and PPN is per line, so a delta would make cost layers and VAT hard to get right.
 */
import { getCurrentActor, recordAudit } from "@/lib/audit-store"
import { purchasePostingBlockedReason } from "@/lib/collection-write-policy"
import { resolveCurrentRole } from "@/lib/access-control"
import { isManagerRoleName } from "@/lib/lan-user-session"
import {
  canReverseGrAccountsPayable,
  grPaidAtReceipt,
  postGrToAccountsPayable,
  resolveGrInvoiceAmount,
  reverseGrAccountsPayable,
} from "@/lib/gr-ap-bridge"
import { resolveGrPayment, grPayModeOf } from "@/lib/gr-payment"
import { isGlTagPosted, postedAmountOnSystemAccount } from "@/lib/ops-gl-bridge"
import {
  applyGrEditInput,
  grTagNumber,
  reverseGrStockAndCost,
  stockInRevisedReceipt,
  syncPoAfterGrReceipts,
  type GoodsReceipt,
  type GrEditInput,
  type GrLine,
  type GrRevisionRecord,
  type GrStore,
} from "@/lib/gr-store"

export type GrReviseOutcome =
  | { ok: true; store: GrStore; receipt: GoodsReceipt; summary: string[] }
  | { ok: false; error: string; summary: string[] }

/** Only owner/admin/manager may revise (also required to post a purchase on a cashier PC). */
function roleBlockedReason(): string | null {
  const role = resolveCurrentRole()
  if (role && !isManagerRoleName(role)) {
    return "Hanya Pemilik, Admin, atau Manager yang bisa mengubah penerimaan barang yang sudah diposting."
  }
  return null
}

/** Can this posted receipt be revised right now? (null error text = yes). */
export function checkGrRevisable(receipt: GoodsReceipt | undefined): { ok: true } | { ok: false; error: string } {
  if (!receipt) return { ok: false, error: "Penerimaan barang tidak ditemukan" }
  if (receipt.status !== "posted") return { ok: false, error: "Hanya penerimaan terposting yang bisa diubah" }
  if ((receipt.returns ?? []).length > 0) {
    return {
      ok: false,
      error: "Penerimaan ini sudah punya retur pembelian — tidak bisa diubah. Batalkan lewat retur, atau buat penerimaan baru.",
    }
  }
  const blocked = purchasePostingBlockedReason() ?? roleBlockedReason()
  if (blocked) return { ok: false, error: blocked }
  return canReverseGrAccountsPayable(receipt)
}

function snapshotRevision(receipt: GoodsReceipt, by: string, reason: string): GrRevisionRecord {
  return {
    revision: receipt.revision ?? 1,
    revisedAt: new Date().toISOString(),
    revisedBy: by,
    reason,
    vendor: receipt.vendor,
    date: receipt.date,
    total: resolveGrInvoiceAmount(receipt),
    paid: grPaidAtReceipt(receipt),
    lines: receipt.lines
      .filter((line) => line.receivedQty > 0)
      .map((line) => ({
        description: line.description,
        ...(line.sku ? { sku: line.sku } : {}),
        unit: line.unit,
        qty: line.receivedQty,
        ...(line.unitCost !== undefined ? { unitCost: line.unitCost } : {}),
        ...(line.discountKind && line.discountValue ? { discountKind: line.discountKind, discountValue: line.discountValue } : {}),
      })),
  }
}

function lineKey(line: GrLine): string {
  return line.id || `${line.itemId ?? line.sku ?? line.description}::${line.unit}`
}

/** Per-line differences for the audit log, e.g. "Gula 1kg: qty 10→12; harga 10.000→11.000". */
export function diffGrLines(before: GrLine[], after: GrLine[]): string[] {
  const out: string[] = []
  const beforeByKey = new Map(before.map((line) => [lineKey(line), line]))
  const seen = new Set<string>()
  for (const line of after) {
    const key = lineKey(line)
    const old = beforeByKey.get(key)
    seen.add(key)
    if (!old) {
      out.push(`${line.description}: baris baru (${line.receivedQty} ${line.unit})`)
      continue
    }
    const changes: string[] = []
    if (old.receivedQty !== line.receivedQty) changes.push(`qty ${old.receivedQty}→${line.receivedQty}`)
    if ((old.unitCost ?? 0) !== (line.unitCost ?? 0)) changes.push(`harga ${old.unitCost ?? 0}→${line.unitCost ?? 0}`)
    const oldDisc = `${old.discountKind ?? ""}${old.discountValue ?? 0}`
    const newDisc = `${line.discountKind ?? ""}${line.discountValue ?? 0}`
    if (oldDisc !== newDisc) changes.push(`diskon ${old.discountValue ?? 0}→${line.discountValue ?? 0}`)
    if (old.unit !== line.unit) changes.push(`satuan ${old.unit}→${line.unit}`)
    if (changes.length > 0) out.push(`${line.description}: ${changes.join(", ")}`)
  }
  for (const [key, old] of beforeByKey) {
    if (!seen.has(key)) out.push(`${old.description}: baris dihapus (${old.receivedQty} ${old.unit})`)
  }
  return out
}

/**
 * A previous save of THIS revision may have stopped halfway and already posted journals. They are
 * only reusable when they carry exactly the amounts the new content needs; otherwise saving would
 * leave journals that disagree with the document, so refuse and say what to do.
 */
function leftoverBookingConflict(next: GoodsReceipt, total: number): string | null {
  const tagNo = grTagNumber(next.number, next.revision)
  const status = next.invoiceStatus ?? "none"
  const treatment = next.noBillTreatment ?? "cash"
  const checks: Array<{ tag: string; expected: number; actual: number }> = [
    {
      tag: `[GRN-AP ${tagNo}]`,
      expected: status !== "none" ? total : 0,
      actual: -postedAmountOnSystemAccount(`[GRN-AP ${tagNo}]`, "ap"),
    },
    {
      tag: `[GRN-NB ${tagNo}]`,
      expected: status === "none" && treatment !== "consignment" ? total : 0,
      actual: -postedAmountOnSystemAccount(`[GRN-NB ${tagNo}]`, treatment === "cash" ? "cash" : "other_income"),
    },
    {
      tag: `[GRN-PAID ${tagNo}]`,
      expected: grPaidAtReceipt(next),
      actual: postedAmountOnSystemAccount(`[GRN-PAID ${tagNo}]`, "ap"),
    },
  ]
  for (const check of checks) {
    if (isGlTagPosted(check.tag) && Math.abs(check.expected - check.actual) > 0.005) {
      return `Revisi sebelumnya terhenti dan sudah memposting jurnal ${check.tag} dengan nilai berbeda dari isi sekarang. Simpan ulang dengan isi yang sama seperti percobaan pertama, atau batalkan penerimaan ini.`
    }
  }
  return null
}

/**
 * Revise a posted receipt. `input` is the full new content (same shape as editing a draft); the
 * number stays. Returns the updated store — the page commits it. On a failure after the old
 * revision was already reversed the error says so; saving the same revision again continues.
 */
export function reviseGoodsReceipt(
  store: GrStore,
  id: string,
  input: GrEditInput,
  opts: { reason: string; by?: string },
): GrReviseOutcome {
  const existing = store.receipts.find((item) => item.id === id)
  const guard = checkGrRevisable(existing)
  if (!guard.ok || !existing) {
    return { ok: false, error: guard.ok ? "Penerimaan barang tidak ditemukan" : guard.error, summary: [] }
  }
  const reason = opts.reason.trim()
  if (!reason) return { ok: false, error: "Isi alasan perubahan — wajib untuk mengubah penerimaan yang sudah diposting.", summary: [] }
  if (input.number.trim().toLowerCase() !== existing.number.trim().toLowerCase()) {
    return { ok: false, error: "Nomor GRN tidak bisa diubah pada revisi.", summary: [] }
  }

  const candidate = applyGrEditInput(store, existing, { ...input, number: existing.number })
  if ("error" in candidate) return { ok: false, error: candidate.error, summary: [] }

  // Vendor may change only while nothing was paid on the bill (a DP was paid to the old vendor).
  const vendorChanged =
    (candidate.vendorId ?? "") !== (existing.vendorId ?? "") ||
    candidate.vendor.trim().toLowerCase() !== existing.vendor.trim().toLowerCase()
  if (vendorChanged && grPaidAtReceipt(existing) > 0) {
    return { ok: false, error: "Vendor tidak bisa diganti karena tagihan sudah dibayar (DP/lunas). Batalkan penerimaan lalu buat ulang.", summary: [] }
  }

  // The new payment must be coherent: total from lines, DP not above it.
  const total = resolveGrInvoiceAmount(candidate)
  const status = candidate.invoiceStatus ?? "none"
  if (status !== "none") {
    const payment = resolveGrPayment({
      mode: grPayModeOf(status, Boolean(candidate.poId)),
      total,
      downPayment: candidate.invoiceAmountPaid ?? 0,
    })
    if (!payment.ok) return { ok: false, error: payment.error, summary: [] }
  }

  const by = opts.by?.trim() || getCurrentActor().name
  const revision = (existing.revision ?? 1) + 1
  const summary: string[] = []
  const conflict = leftoverBookingConflict({ ...candidate, revision }, total)
  if (conflict) return { ok: false, error: conflict, summary }

  // 1) Reverse the current revision (money + stock), tagged with ITS revision.
  const money = reverseGrAccountsPayable(existing, { reason: `revisi: ${reason}` })
  if (!money.ok) {
    return {
      ok: false,
      error: `${money.error} Simpan revisi lagi setelah masalahnya beres untuk melanjutkan.`,
      summary: money.done,
    }
  }
  summary.push(...money.done)
  const stockOut = reverseGrStockAndCost(existing)
  if (!stockOut.ok) {
    return { ok: false, error: `${stockOut.error} Jurnal sudah dibalik; simpan revisi lagi untuk melanjutkan.`, summary }
  }
  if (!stockOut.alreadyDone) summary.push(`stok revisi lama dikembalikan (${stockOut.stockLines} item)`)

  // 2) New revision: same document, content replaced, history appended.
  const alreadyRecorded = (existing.revisions ?? []).some((r) => r.revision === (existing.revision ?? 1))
  const next: GoodsReceipt = {
    ...candidate,
    status: "posted",
    revision,
    revisions: alreadyRecorded ? existing.revisions : [...(existing.revisions ?? []), snapshotRevision(existing, by, reason)],
    updatedAt: new Date().toISOString(),
  }
  const nextStore: GrStore = { receipts: store.receipts.map((item) => (item.id === id ? next : item)) }

  // 3) Post it: stock/cost, then Persediaan/Utang (+ DP) under the new revision's tags.
  const stockIn = stockInRevisedReceipt(nextStore, next)
  if (!stockIn.ok) {
    return { ok: false, error: `${stockIn.error} Revisi lama sudah dibalik; simpan revisi lagi untuk melanjutkan.`, summary }
  }
  if (!stockIn.alreadyDone) summary.push(`stok revisi ${revision} masuk (${stockIn.stockLines} item)`)
  const posted: GoodsReceipt = stockIn.receipt
  const ap = postGrToAccountsPayable(posted)
  if (!ap.ok && "error" in ap) {
    return { ok: false, error: `${ap.error} Simpan revisi lagi untuk melanjutkan.`, summary }
  }
  if (ap.ok) summary.push(`tagihan ${ap.billNumber} (${ap.status}) · ${ap.amount}`)
  else if ("skipped" in ap) summary.push(ap.reason)

  const finalStore: GrStore = { receipts: store.receipts.map((item) => (item.id === id ? posted : item)) }
  syncPoAfterGrReceipts(finalStore, posted.poId)

  try {
    const diff = diffGrLines(existing.lines, posted.lines)
    recordAudit({
      action: "gr-revise",
      module: "Procurement",
      entity: `GRN ${existing.number}`,
      details: `Revisi ${revision - 1}→${revision} oleh ${by}: ${reason}. ${diff.length > 0 ? diff.slice(0, 12).join("; ") : "Tanpa perubahan baris."}${diff.length > 12 ? ` (+${diff.length - 12} lainnya)` : ""}`,
      metadata: { receiptId: id, revision, lineChanges: diff },
    })
  } catch {
    /* audit is best-effort */
  }
  return { ok: true, store: finalStore, receipt: posted, summary }
}
