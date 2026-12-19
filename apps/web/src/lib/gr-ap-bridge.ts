/**
 * Bridge GRN → AP + Buku Besar.
 * - Vendor GR ditautkan ke Manajemen Vendor, lalu disinkron ke pemasok Utang Usaha.
 * - Tagihan dibuat bila status invoice unpaid/partial (atau paid).
 * - Nilai tagihan = total GRN dari baris (diskon + PPN); `invoiceAmount` hanya dihormati bila
 *   ada pada GRN lama. Dari PO tanpa harga di baris: qty × harga PO.
 */

import {
  createApBill,
  createApVendor,
  loadApStore,
  persistApStore,
  type ApBill,
  type ApStore,
} from "@/lib/ap-store"
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"
import type { GoodsReceipt, GrInvoiceStatus, GrReturn } from "@/lib/gr-store"
import { computeGrPurchaseTaxTotals, grCreditableVat } from "@/lib/gr-purchase-tax"
import { grNetCostLines } from "@/lib/gr-discount"
import { loadTaxSettings } from "@/lib/tax-settings"
import { postCashBankMovement } from "@/lib/cash-bank-posting"
import { loadPoStore } from "@/lib/po-store"
import { businessDate } from "@/lib/business-day"
import {
  isGrNoBillPostedToGl,
  isGrPostedToGl,
  postGrInventoryApToGl,
  postGrNoBillToGl,
  postGrPaidToGl,
  postGrReversalToGl,
  postPurchaseReturnToGl,
  postedAmountOnSystemAccount,
  reverseTaggedJournalToGl,
} from "@/lib/ops-gl-bridge"
import { findVendorByIdOrName, type Vendor } from "@/lib/vendor-store"

function today(): string {
  return businessDate(new Date())
}

function money(amount: number): number {
  return roundMoney(Math.max(0, amount), {
    code: loadCurrencySettings().code,
    locale: "",
  })
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate.slice(0, 10)}T12:00:00`)
  d.setDate(d.getDate() + days)
  return businessDate(d)
}

function dueDateFromPaymentTerms(issueDate: string, terms: string): string {
  const match = /NET\s*(\d+)/i.exec(terms)
  const days = match ? Number(match[1]) : 0
  if (!Number.isFinite(days) || days <= 0) return issueDate.slice(0, 10)
  return addDays(issueDate, days)
}

function resolveProcurementVendor(receipt: GoodsReceipt): Vendor | undefined {
  if (receipt.vendorId) {
    const byId = findVendorByIdOrName(receipt.vendorId)
    if (byId) return byId
  }
  return findVendorByIdOrName(receipt.vendor)
}

function findOrCreateApVendorFromMaster(
  store: ApStore,
  receipt: GoodsReceipt,
): { store: ApStore; vendorId: string; master?: Vendor } {
  const master = resolveProcurementVendor(receipt)
  const name = (master?.name || receipt.vendor).trim()
  const existing = store.vendors.find(
    (v) => v.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (existing) {
    // Sinkron email/perusahaan dari master bila masih kosong.
    if (master && (!existing.email || !existing.company)) {
      const vendors = store.vendors.map((v) =>
        v.id === existing.id
          ? {
              ...v,
              email: v.email || master.email || undefined,
              company: v.company || master.name,
            }
          : v,
      )
      return { store: { ...store, vendors }, vendorId: existing.id, master }
    }
    return { store, vendorId: existing.id, master }
  }

  const vendor = createApVendor({
    name,
    email: master?.email,
    company: master?.name || name,
    status: "active",
  })
  return {
    store: { ...store, vendors: [vendor, ...store.vendors] },
    vendorId: vendor.id,
    master,
  }
}

function nextBillNumber(store: ApStore, grNumber: string): string {
  const base = `BILL-${grNumber.replace(/^GRN-?/i, "").slice(0, 16) || Date.now().toString(36).toUpperCase()}`
  if (!store.bills.some((b) => b.number === base)) return base
  return `${base}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
}

/**
 * Hitung nilai tagihan dari baris GR × harga satuan PO.
 * Tanpa PO / tanpa harga → 0.
 */
export function estimateGrBillAmount(receipt: GoodsReceipt): number {
  if (!receipt.poId) return 0
  const po = loadPoStore().orders.find((o) => o.id === receipt.poId)
  if (!po) return 0
  let total = 0
  for (const line of receipt.lines) {
    if (line.receivedQty <= 0) continue
    const poLine = po.lines.find((l) => l.id === line.poLineId)
    const unitPrice = Math.max(0, Number(poLine?.unitPrice) || 0)
    total += line.receivedQty * unitPrice
  }
  return money(total)
}

export function resolveGrInvoiceAmount(receipt: GoodsReceipt): number {
  const explicit = money(Number(receipt.invoiceAmount) || 0)
  if (explicit > 0) return explicit
  // Line + final discounts come off before PPN (same base as the FIFO layers).
  const fromLines = computeGrPurchaseTaxTotals({
    lines: grNetCostLines(receipt),
    mode: receipt.purchaseTaxMode,
    ratePercent: receipt.purchaseTaxPercent,
  })
  if (fromLines.total > 0) return money(fromLines.total)
  return estimateGrBillAmount(receipt)
}

function effectiveInvoiceStatus(receipt: GoodsReceipt): GrInvoiceStatus {
  if (receipt.invoiceStatus) return receipt.invoiceStatus
  // Legacy: GR dari PO tanpa status → anggap unpaid (buat tagihan terbuka).
  return receipt.poId ? "unpaid" : "none"
}

/** Tagihan terbuka (belum lunas / sebagian) untuk pemasok Utang Usaha. */
export function listOpenApBillsForVendorName(vendorName: string): ApBill[] {
  const name = vendorName.trim().toLowerCase()
  if (!name) return []
  const store = loadApStore()
  const vendor = store.vendors.find((v) => v.name.trim().toLowerCase() === name)
  if (!vendor) return []
  return store.bills.filter((bill) => {
    if (bill.vendorId !== vendor.id) return false
    if (bill.status === "paid") return false
    const outstanding = Math.max(0, bill.amount - bill.amountPaid)
    return outstanding > 0 || bill.status === "partial" || bill.status === "received" || bill.status === "draft"
  })
}

export function postGrToAccountsPayable(
  receipt: GoodsReceipt,
):
  | { ok: true; billNumber: string; amount: number; status: string }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; error: string } {
  const invoiceStatus = effectiveInvoiceStatus(receipt)
  if (invoiceStatus === "none") {
    const booked = postGrNoBillJournal(receipt)
    if (!booked.ok) return { ok: false, error: `Stok masuk, tetapi jurnal GL gagal: ${booked.error}` }
    return { ok: false, skipped: true, reason: `Tanpa tagihan utang — ${booked.note}` }
  }

  const amount = resolveGrInvoiceAmount(receipt)
  if (amount <= 0) {
    return {
      ok: false,
      skipped: true,
      reason: receipt.poId
        ? "Nilai tagihan 0 (isi harga modal pada baris atau harga PO) — AP tidak dibuat."
        : "Nilai penerimaan 0 (isi harga modal pada baris) — utang tidak tercatat.",
    }
  }

  try {
    let store = loadApStore()
    const linked = findOrCreateApVendorFromMaster(store, receipt)
    store = linked.store
    const currency = loadCurrencySettings().code
    const issueDate = receipt.date || today()
    const dueDate = dueDateFromPaymentTerms(
      issueDate,
      linked.master?.paymentTerms || "NET 30",
    )

    let amountPaid = money(Number(receipt.invoiceAmountPaid) || 0)
    if (invoiceStatus === "paid") amountPaid = amount
    if (invoiceStatus === "unpaid") amountPaid = 0
    if (amountPaid > amount) amountPaid = amount

    const billStatus =
      amountPaid >= amount
        ? ("paid" as const)
        : amountPaid > 0
          ? ("partial" as const)
          : ("received" as const)

    const base = createApBill({
      number: nextBillNumber(store, receipt.number),
      vendorId: linked.vendorId,
      status: billStatus,
      amount,
      currency,
      issueDate,
      dueDate,
      memo: `Dari GRN ${receipt.number}${receipt.poNumber && receipt.poNumber !== "—" ? ` · PO ${receipt.poNumber}` : ""} · invoice ${invoiceStatus}`,
    })
    const bill: ApBill = { ...base, amountPaid, status: billStatus }

    persistApStore({
      ...store,
      bills: [bill, ...store.bills],
    })

    // #222: PKP stores book the creditable PPN as PPN Masukan instead of inventory.
    const vatAmount = grCreditableVat(
      { lines: grNetCostLines(receipt), mode: receipt.purchaseTaxMode, ratePercent: receipt.purchaseTaxPercent },
      amount,
      loadTaxSettings().pkp,
    )
    // Jurnal persediaan/utang hanya untuk yang masih terbuka (unpaid/partial).
    if (billStatus === "received" || billStatus === "partial") {
      // Untuk partial: jurnal nilai penuh persediaan vs utang (pembayaran terpisah di AP).
      const gl = postGrInventoryApToGl({ grNumber: receipt.number, amount, vatAmount })
      if (!gl.ok) {
        return {
          ok: false,
          error: `Tagihan AP ${bill.number} dibuat, tetapi jurnal GL gagal: ${gl.error}`,
        }
      }
    } else if (billStatus === "paid") {
      // Barang masuk tetap perlu Dr Persediaan; offset bisa dianggap sudah dibayar tunai → Cr Kas.
      // Tetap pakai AP/GL inventory path nilai penuh agar stok valuasi konsisten; pembayaran tercatat di AP.
      const gl = postGrInventoryApToGl({ grNumber: receipt.number, amount, vatAmount })
      if (!gl.ok) {
        return {
          ok: false,
          error: `Tagihan AP ${bill.number} (lunas) dibuat, tetapi jurnal GL gagal: ${gl.error}`,
        }
      }
    }

    // #194: the part already paid at receipt (DP / lunas) settles Utang against Kas or Bank (default: cash drawer/hand).
    if (amountPaid > 0) {
      const paidFromKind = receipt.paidFromKind ?? "cash"
      const paid = postGrPaidToGl({ grNumber: receipt.number, amount: amountPaid, paidFromKind, date: issueDate })
      if (!paid.ok) {
        return {
          ok: false,
          error: `Tagihan AP ${bill.number} dibuat, tetapi jurnal pelunasan GL gagal: ${paid.error}`,
        }
      }
      // #226: mirror the payment in Kas & Bank.
      postCashBankMovement({
        kind: paidFromKind, direction: "out", amount: amountPaid,
        ref: `GRN-PAID ${receipt.number}`, memo: `Bayar penerimaan barang ${receipt.number}`, date: issueDate,
      })
    }

    return { ok: true, billNumber: bill.number, amount, status: billStatus }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Gagal membuat tagihan AP",
    }
  }
}

/**
 * #223: a GR without a bill still changes the stock, so the GL must follow:
 * cash (default) → Dr Persediaan / Cr Kas; bonus → Dr Persediaan / Cr Pendapatan Lain-lain;
 * consignment → no journal (goods are not owned). Value = invoice amount or the line total.
 */
export function postGrNoBillJournal(receipt: GoodsReceipt): { ok: true; note: string } | { ok: false; error: string } {
  const treatment = receipt.noBillTreatment ?? "cash"
  if (treatment === "consignment") return { ok: true, note: "barang titipan, tanpa jurnal." }
  const amount = resolveGrInvoiceAmount(receipt)
  if (amount <= 0) return { ok: true, note: "nilai barang 0, tanpa jurnal." }
  const vatAmount = treatment === "cash"
    ? grCreditableVat(
        { lines: grNetCostLines(receipt), mode: receipt.purchaseTaxMode, ratePercent: receipt.purchaseTaxPercent },
        amount,
        loadTaxSettings().pkp,
      )
    : 0
  const gl = postGrNoBillToGl({ grNumber: receipt.number, amount, treatment, vatAmount, date: receipt.date || today() })
  if (!gl.ok) return { ok: false, error: gl.error }
  if (treatment === "cash") {
    postCashBankMovement({
      kind: "cash", direction: "out", amount,
      ref: `GRN-NB ${receipt.number}`, memo: `Penerimaan barang tunai ${receipt.number}`, date: receipt.date || today(),
    })
  }
  return {
    ok: true,
    note: treatment === "cash"
      ? "dijurnal Persediaan / Kas (dibayar tunai)."
      : "dijurnal Persediaan / Pendapatan Lain-lain (barang bonus).",
  }
}

/** #229: journals (GR → Utang or GR without bill) already exist for this GR number. */
export function grNumberHasJournal(number: string): boolean {
  return isGrPostedToGl(number) || isGrNoBillPostedToGl(number)
}

function billsOfReceipt(store: ApStore, receipt: GoodsReceipt): ApBill[] {
  const prefix = `Dari GRN ${receipt.number} `.toLowerCase()
  return store.bills.filter((bill) => (bill.memo ?? "").toLowerCase().startsWith(prefix))
}

/**
 * #217: a posted GR whose bill already has payments cannot simply be voided — the supplier
 * payment must be cancelled or settled through a purchase return first.
 */
export function canReverseGrAccountsPayable(
  receipt: GoodsReceipt,
): { ok: true } | { ok: false; error: string } {
  const paid = billsOfReceipt(loadApStore(), receipt).find((bill) => bill.amountPaid > 0)
  if (paid) {
    return {
      ok: false,
      error: `Tagihan ${paid.number} sudah dibayar sebagian/lunas. Batalkan pembayarannya atau buat retur pembelian dulu.`,
    }
  }
  return { ok: true }
}

/** #217: remove the unpaid bill(s) of a reversed GR and reverse the Persediaan/Utang journal. */
export function reverseGrAccountsPayable(
  receipt: GoodsReceipt,
): { ok: true; removed: number } | { ok: false; error: string } {
  const guard = canReverseGrAccountsPayable(receipt)
  if (!guard.ok) return guard
  // #223: undo the no-bill journal (cash / bonus) if one was posted.
  const noBill = reverseTaggedJournalToGl({
    tag: `[GRN-NB ${receipt.number}]`,
    reversalTag: `[GRN-NB-REV ${receipt.number}]`,
    memo: "Pembatalan penerimaan tanpa tagihan",
    date: today(),
  })
  if (!noBill.ok) return { ok: false, error: `Jurnal pembatalan GL gagal: ${noBill.error}` }
  if (!("skipped" in noBill) && (receipt.noBillTreatment ?? "cash") === "cash") {
    postCashBankMovement({
      kind: "cash", direction: "in", amount: resolveGrInvoiceAmount(receipt),
      ref: `GRN-NB-REV ${receipt.number}`, memo: `Pembatalan penerimaan tunai ${receipt.number}`, date: today(),
    })
  }
  const store = loadApStore()
  const bills = billsOfReceipt(store, receipt)
  if (bills.length === 0) return { ok: true, removed: 0 }
  const amount = bills.reduce((sum, bill) => sum + bill.amount, 0)
  persistApStore({ ...store, bills: store.bills.filter((bill) => !bills.includes(bill)) })
  if (isGrPostedToGl(receipt.number) && amount > 0) {
    const gl = postGrReversalToGl({ grNumber: receipt.number, amount: money(amount), date: today() })
    if (!gl.ok) return { ok: false, error: `Tagihan dihapus, tetapi jurnal GL gagal: ${gl.error}` }
  }
  return { ok: true, removed: bills.length }
}

/**
 * #224: settle a purchase return. The returned value is first deducted from the GR's open
 * bill(s) (nota debet); whatever was already paid comes back from the supplier as cash.
 * GR without a bill: cash → refund to Kas; bonus → reverses Pendapatan Lain-lain;
 * consignment → nothing to book. The PPN Masukan share mirrors the original GR journal.
 */
export function postPurchaseReturnToAp(
  receipt: GoodsReceipt,
  ret: GrReturn,
): { ok: true; apReduced: number; cashRefund: number } | { ok: false; error: string } {
  const value = money(ret.amount)
  if (value <= 0) return { ok: true, apReduced: 0, cashRefund: 0 }
  const invoiceStatus = effectiveInvoiceStatus(receipt)
  const treatment = receipt.noBillTreatment ?? "cash"
  if (invoiceStatus === "none" && treatment === "consignment") return { ok: true, apReduced: 0, cashRefund: 0 }

  const originalTag = invoiceStatus === "none" ? `[GRN-NB ${receipt.number}]` : `[GRN-AP ${receipt.number}]`
  const billAmount = resolveGrInvoiceAmount(receipt)
  const originalVat = postedAmountOnSystemAccount(originalTag, "vat_in")
  const vatAmount = billAmount > 0 && originalVat > 0 ? money((originalVat * value) / billAmount) : 0

  let apReduced = 0
  if (invoiceStatus !== "none") {
    const store = loadApStore()
    let remaining = value
    const touched = new Set<string>()
    const bills = store.bills.map((bill) => {
      if (remaining <= 0 || !billsOfReceipt(store, receipt).includes(bill)) return bill
      const outstanding = Math.max(0, bill.amount - bill.amountPaid)
      const cut = money(Math.min(outstanding, remaining))
      if (cut <= 0) return bill
      remaining = money(remaining - cut)
      apReduced = money(apReduced + cut)
      touched.add(bill.id)
      const amount = money(bill.amount - cut)
      const status = bill.amountPaid >= amount ? ("paid" as const) : bill.amountPaid > 0 ? ("partial" as const) : bill.status
      return {
        ...bill,
        amount,
        status,
        memo: `${bill.memo ?? ""} · retur ${ret.number} −${cut}`.trim(),
        updatedAt: new Date().toISOString(),
      }
    })
    if (touched.size > 0) persistApStore({ ...store, bills })
  }

  const rest = money(value - apReduced)
  const gl = postPurchaseReturnToGl({
    returnNumber: ret.number,
    grNumber: receipt.number,
    amount: value,
    apAmount: apReduced,
    cashAmount: invoiceStatus === "none" && treatment === "bonus" ? 0 : rest,
    otherIncomeAmount: invoiceStatus === "none" && treatment === "bonus" ? rest : 0,
    vatAmount: treatment === "bonus" && invoiceStatus === "none" ? 0 : vatAmount,
    date: ret.date,
  })
  if (!gl.ok) return { ok: false, error: `Retur tercatat, tetapi jurnal GL gagal: ${gl.error}` }
  const cashRefund = invoiceStatus === "none" && treatment === "bonus" ? 0 : rest
  if (cashRefund > 0) {
    // #226: the supplier's refund also lands in Kas & Bank.
    postCashBankMovement({
      kind: "cash", direction: "in", amount: cashRefund,
      ref: `GR-RET ${ret.number}`, memo: `Uang kembali retur pembelian ${ret.number}`, date: ret.date,
    })
  }
  return { ok: true, apReduced, cashRefund }
}
