/**
 * E13: Z-report tutup shift lengkap — angka berformat Rupiah, rincian per metode
 * bayar, void/refund/retur, kas masuk/keluar, waktu tutup & penyetuju selisih.
 * Murni (tanpa storage) agar mudah diuji.
 */
export type ZReportSale = {
  shiftId: string | null
  status: "completed" | "voided" | "refunded"
  paymentMethod: string
  total: number
  returnedAmount?: number
}

/** Soft cap nota yang di-scan untuk Z-report (Phase 5) — agregat tetap akurat hingga cap. */
export const Z_REPORT_SALES_SCAN_CAP = 5_000

export type ZReportInput = {
  shift: { id: string; registerCode?: string | null; cashierName: string; openedAt: string; openingCash: number }
  sales: ZReportSale[]
  cashRefunds: number
  cashIn: number
  cashOut: number
  /** Rincian kas keluar yang disetor ke rekening (sudah termasuk di `cashOut`); hanya untuk tampilan. */
  cashOutTransfers?: { label: string; amount: number }[]
  expectedCash: number
  countedCash: number | null
  variance: number | null
  closedAt: string
  closedBy: string
  approver?: string | null
  formatMoney: (value: number) => string
  formatDateTime?: (iso: string) => string
  /**
   * Kasir: sembunyikan penjualan tunai / ekspektasi / selisih agar tidak bisa
   * menyesuaikan hitungan laci dengan angka sistem (blind count).
   */
  blindDrawer?: boolean
  /** true bila daftar sales dipotong sebelum agregat (lihat Z_REPORT_SALES_SCAN_CAP). */
  salesTruncated?: boolean
}

export type ZReportJob = {
  kind: "shift-report"
  documentNo: string
  headerLines: string[]
  metaLines: { label: string; value: string }[]
  lines: never[]
  totalLabel: string
  total: number
  footerLines: string[]
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Tunai",
  card: "Kartu / bank",
  bank: "Bank / e-wallet",
  qr: "QRIS",
  qris: "QRIS",
  transfer: "Transfer",
  ewallet: "E-wallet",
}

export function paymentMethodLabel(method: string): string {
  return METHOD_LABEL[method] ?? method
}

function defaultDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "short", timeStyle: "short" })
}

export function buildZReport(input: ZReportInput): ZReportJob {
  const fmt = input.formatMoney
  const dt = input.formatDateTime ?? defaultDateTime
  const own = input.sales.filter((s) => s.shiftId === input.shift.id)
  const completed = own.filter((s) => s.status === "completed")
  const voided = own.filter((s) => s.status === "voided")
  const refunded = own.filter((s) => s.status === "refunded")
  const byMethod = new Map<string, { count: number; total: number }>()
  for (const s of completed) {
    const row = byMethod.get(s.paymentMethod) ?? { count: 0, total: 0 }
    row.count += 1
    row.total += s.total
    byMethod.set(s.paymentMethod, row)
  }
  const gross = completed.reduce((sum, s) => sum + s.total, 0)
  const partialReturns = completed.reduce((sum, s) => sum + (s.returnedAmount ?? 0), 0)
  const sum = (rows: ZReportSale[]) => rows.reduce((acc, s) => acc + s.total, 0)
  // Pengurang ditulis "-Rp x" hanya bila ada nilainya (bukan "-Rp 0").
  const minus = (amount: number) => (amount > 0 ? `-${fmt(amount)}` : fmt(0))
  const order = ["cash", "card", "qr", "qris", "transfer", "ewallet"]
  const methods = [...byMethod.entries()].sort(
    (a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99),
  )

  // Setor/transfer sudah termasuk di "Kas keluar"; baris rincian hanya memberi tahu ke mana uangnya.
  const transferLines = (input.cashOutTransfers ?? [])
    .filter((t) => t.amount > 0)
    .map((t) => ({ label: `  ↳ Transfer ke ${t.label}`, value: minus(t.amount) }))

  const blind = Boolean(input.blindDrawer)
  const meta: { label: string; value: string }[] = [
    { label: "Shift", value: input.shift.id },
    ...(input.shift.registerCode ? [{ label: "Register", value: input.shift.registerCode }] : []),
    { label: "Kasir", value: input.shift.cashierName },
    { label: "Dibuka", value: dt(input.shift.openedAt) },
    { label: "Ditutup", value: dt(input.closedAt) },
    { label: "Ditutup oleh", value: input.closedBy },
    { label: "== PENJUALAN ==", value: "" },
    { label: "Transaksi selesai", value: String(completed.length) },
    ...methods.map(([method, row]) => ({
      label: `${paymentMethodLabel(method)} (${row.count})`,
      // Blind: jangan bocorkan omzet tunai (sama dengan penjualan tunai).
      value:
        blind && (method === "cash" || method === "Tunai") ? "—" : fmt(row.total),
    })),
    ...(blind
      ? []
      : [
          { label: "Penjualan kotor", value: fmt(gross) },
          { label: `Void (${voided.length})`, value: fmt(sum(voided)) },
          { label: `Refund (${refunded.length})`, value: fmt(sum(refunded)) },
          { label: "Retur sebagian", value: fmt(partialReturns) },
        ]),
    { label: "== KAS LACI ==", value: "" },
    { label: "Modal awal", value: fmt(input.shift.openingCash) },
    ...(blind
      ? [
          { label: "Kas masuk", value: fmt(input.cashIn) },
          { label: "Kas keluar", value: minus(input.cashOut) },
          ...transferLines,
          {
            label: "Hitungan fisik",
            value: input.countedCash === null ? "-" : fmt(input.countedCash),
          },
          { label: "Catatan", value: "Blind count — ekspektasi/tunai disembunyikan" },
        ]
      : [
          { label: "Penjualan tunai", value: fmt(byMethod.get("cash")?.total ?? 0) },
          { label: "Retur/refund tunai", value: minus(input.cashRefunds) },
          { label: "Kas masuk", value: fmt(input.cashIn) },
          { label: "Kas keluar", value: minus(input.cashOut) },
          ...transferLines,
          { label: "Ekspektasi kas", value: fmt(input.expectedCash) },
          {
            label: "Hitungan fisik",
            value: input.countedCash === null ? "-" : fmt(input.countedCash),
          },
          { label: "Selisih", value: input.variance === null ? "-" : fmt(input.variance) },
        ]),
    ...(input.approver ? [{ label: "Penyetuju selisih", value: input.approver }] : []),
    ...(input.salesTruncated
      ? [
          {
            label: "Catatan",
            value: `Agregat dipotong setelah ${Z_REPORT_SALES_SCAN_CAP.toLocaleString("id-ID")} nota (cek master)`,
          },
        ]
      : []),
  ]

  return {
    kind: "shift-report",
    documentNo: input.shift.id,
    headerLines: ["LAPORAN TUTUP SHIFT (Z-REPORT)"],
    metaLines: meta,
    lines: [],
    // Baris total = penjualan bersih (ekspektasi kas sudah ada di blok KAS LACI — tidak dicetak dua kali).
    totalLabel: "PENJUALAN BERSIH",
    total: gross - partialReturns,
    // Laporan internal: tanpa footer struk pelanggan. Tanpa daftar nota per baris (Phase 5).
    footerLines: ["Tanda tangan kasir: ________", "Tanda tangan supervisor: ________"],
  }
}

/** Ambil nota satu shift untuk Z-report dengan soft cap (hindari scan 10k+ di main thread). */
export function collectShiftSalesForZReport<T extends ZReportSale>(
  sales: T[],
  shiftId: string,
  cap = Z_REPORT_SALES_SCAN_CAP,
): { rows: T[]; truncated: boolean } {
  const rows: T[] = []
  let truncated = false
  for (const sale of sales) {
    if (sale.shiftId !== shiftId) continue
    if (rows.length >= cap) {
      truncated = true
      break
    }
    rows.push(sale)
  }
  return { rows, truncated }
}
