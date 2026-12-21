import { businessDate } from "@/lib/business-day"
import { SALES_LOCAL_CAP } from "@/lib/store-sync-policy"
import type { SaleReturnEvent } from "@/lib/pos-returns"
/**
 * Ledger penjualan POS (starter lokal): setiap penjualan selesai menjadi
 * record persisten dengan nomor nota, shift, kasir, baris, dan pembayaran —
 * bahan struk/reprint, rekonsiliasi shift, dan (kelak) sync ke master.
 */

export const POS_SALES_KEY = "starter.pos.sales"
export const POS_CASH_MOVEMENTS_KEY = "starter.pos.cash-movements"
export const POS_REGISTER_CODE_KEY = "starter.pos.register-code"
export const POS_SALE_SEQUENCE_KEY = "starter.pos.sale-sequence"
export const POS_SALES_UPDATED_EVENT = "starter:pos-sales-updated"
/**
 * Retensi lokal = batas hydrate master (Phase 1 perf).
 * UI kasir hanya memegang window lebih kecil (`POS_SALES_UI_WINDOW`).
 */
export const POS_SALES_RETENTION = SALES_LOCAL_CAP
/** Window di memori React POS — bukan seluruh ledger. */
export const POS_SALES_UI_WINDOW = 500

export type PosSaleLine = {
  productId: string
  name: string
  sku: string
  quantity: number
  /** Satuan jual baris ini (default satuan dasar item). */
  unit?: string
  /** Qty yang dipotong dari stok (satuan dasar). */
  baseQuantity?: number
  unitPrice: number
  lineTotal: number
  /** HPP per satuan jual (untuk laba kotor laporan). */
  unitCost?: number
  /** Penanda override harga (approval master bila ada) — divalidasi server (B15). */
  priceOverride?: PosApprovalMarker
  /** Qty dasar yang benar-benar dipotong master (stok kurang → bisa < baseQuantity). */
  stockDeducted?: number
}

export type PosApprovalMarker = {
  approvalId?: string | null
  approverUsername?: string | null
  source?: string
  targetId?: string
}

export type PosSaleRecord = {
  id: string
  saleNo: string
  /** Kode register penerbit (anti-bentrok multi-perangkat, lihat allocateSaleNo). */
  registerCode: string
  shiftId: string | null
  cashierUsername: string
  cashierName: string
  completedAt: string
  lines: PosSaleLine[]
  itemCount: number
  subtotal: number
  discount: number
  tax: number
  total: number
  paymentMethod: string
  /** Akun Kas & Bank yang menerima pembayaran (bridge keuangan). */
  paymentAccountId?: string | null
  tendered: number
  change: number
  paymentReference: string | null
  status: "completed" | "voided" | "refunded"
  /** Master: when status last changed (void/refund) — refund ledger date (#253 A8). */
  statusUpdatedAt?: string | null
  /** Master row update time — fallback event time for partial returns. */
  updatedAt?: string
  /** Promo yang diterapkan (id definisi di promo-store), bila ada. */
  promoId?: string | null
  promoCode?: string | null
  promoName?: string | null
  /** Bagian dari `discount` yang berasal dari promo (selainnya: diskon manual / poin). */
  promoDiscount?: number
  /** Member loyalitas yang dipakai transaksi ini, bila ada. */
  memberId?: string | null
  memberName?: string | null
  memberCode?: string | null
  memberTier?: string | null
  pointsEarned?: number
  pointsRedeemed?: number
  /** Nilai uang dari poin yang ditukar (sudah termasuk dalam `discount`). */
  pointsRedeemValue?: number
  /** Voucher belanja berikutnya yang diterbitkan transaksi ini, bila ada. */
  issuedVoucherCode?: string | null
  issuedVoucherExpiresAt?: string | null
  /** Voucher terbit (record promo) yang dikirim bersama nota; master menyimpannya. Hanya ada di payload kirim. */
  issuedVoucherPromo?: Record<string, unknown>
  /** Approval diskon manual (bila ada) — divalidasi server. */
  discountApproval?: PosApprovalMarker | null
  /** Retur per baris (B24): qty yang sudah diretur per indeks baris + total uang retur. */
  returnMode?: "lines"
  returnedQuantities?: number[]
  returnedAmount?: number
  /**
   * Tukar barang: this receipt replaces returned goods; `exchangeCredit` (the return amount) paid
   * part of it, so `tendered` = cash + credit. Reports show the pair as ONE transaction.
   */
  exchangeReturnId?: string | null
  exchangeFromSaleNo?: string | null
  exchangeCredit?: number
  /** Dated returns (omzet drops on the return day, see pos-returns `saleReturnEvents`). */
  returnEvents?: SaleReturnEvent[]
  /**
   * Master: poin member sudah diterapkan server dari nota klien jarak jauh (kasir slave / browser) dan
   * dibalik server saat void/retur. UI master tidak boleh membalik poin lagi bila `applied`.
   */
  memberEffect?: { applied: true; memberId: string } & Record<string, unknown>
  /** Master: review reason codes (`kode:itemId`), labelled by `reviewReasonLabel`. */
  reviewReasons?: string[]
  /**
   * Master (B4 edge case): a void / refund / return whose units filled another sale's negative
   * stock. Each entry is posted once as `[FIFO-MINUS <saleNo> <key>]`.
   */
  fifoCorrections?: Array<{ key: string; amount: number; date?: string }>
}

/** Tujuan setor/transfer kas keluar: rekening bank pemilik dari daftar yang diizinkan di Pengaturan POS. */
export type CashOutDestination = { kind: "bank"; accountId: string; accountLabel: string }

export type PosCashMovement = {
  id: string
  shiftId: string
  /** Setor/transfer tetap "cash-out" (laci berkurang) — rumus kas tutup shift tidak berubah. */
  kind: "cash-in" | "cash-out"
  amount: number
  reason: string
  actorUsername: string
  at: string
  /** Hanya kas keluar: uang dipindah ke rekening bank, bukan beban. */
  destination?: CashOutDestination
}

function readList<T>(key: string): T[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "[]") as T[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Cache parse ledger POS — blob 5k nota mahal diulang di banyak hook Dasbor. */
let salesParsedCache: { raw: string; rows: PosSaleRecord[] } | null = null

function writeList<T>(key: string, rows: T[]): void {
  try {
    const serialized = JSON.stringify(rows)
    localStorage.setItem(key, serialized)
    if (key === POS_SALES_KEY) {
      salesParsedCache = { raw: serialized, rows: rows as PosSaleRecord[] }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(POS_SALES_UPDATED_EVENT))
      }
    }
  } catch {
    // storage unavailable
  }
}

export function loadPosSales(): PosSaleRecord[] {
  try {
    const raw = localStorage.getItem(POS_SALES_KEY) ?? "[]"
    if (salesParsedCache && salesParsedCache.raw === raw) return salesParsedCache.rows
    const parsed = JSON.parse(raw) as unknown
    const rows = Array.isArray(parsed) ? (parsed as PosSaleRecord[]) : []
    salesParsedCache = { raw, rows }
    return rows
  } catch {
    return []
  }
}

/** Nota terbaru untuk UI POS (hindari memegang 5k+ di React state). */
export function loadRecentPosSales(limit = POS_SALES_UI_WINDOW): PosSaleRecord[] {
  return loadPosSales().slice(0, Math.max(1, limit))
}

export function appendPosSale(sale: PosSaleRecord): PosSaleRecord[] {
  const next = [sale, ...loadPosSales()].slice(0, POS_SALES_RETENTION)
  writeList(POS_SALES_KEY, next)
  return next
}

/** Ganti seluruh ledger (void/retur). Di desktop ini masuk SQLite, bukan localStorage. */
export function savePosSales(rows: PosSaleRecord[]): PosSaleRecord[] {
  const next = rows.slice(0, POS_SALES_RETENTION)
  writeList(POS_SALES_KEY, next)
  return next
}

/**
 * Patch satu nota di ledger penuh, lalu kembalikan window UI.
 * Jangan `savePosSales` dari state React window — itu memangkas ledger.
 */
export function patchPosSale(
  saleId: string,
  patch: Partial<PosSaleRecord> | ((sale: PosSaleRecord) => PosSaleRecord),
): PosSaleRecord[] {
  const all = loadPosSales()
  const next = all.map((sale) => {
    if (sale.id !== saleId) return sale
    return typeof patch === "function" ? patch(sale) : { ...sale, ...patch }
  })
  savePosSales(next)
  return next.slice(0, POS_SALES_UI_WINDOW)
}

/** Merge/upsert banyak nota (migrasi historis) — satu tulis ke storage. */
export function upsertPosSales(sales: PosSaleRecord[]): PosSaleRecord[] {
  const byId = new Map<string, PosSaleRecord>()
  const byNo = new Map<string, string>()
  for (const sale of loadPosSales()) {
    if (!sale?.id) continue
    byId.set(sale.id, sale)
    if (sale.saleNo) byNo.set(sale.saleNo.toUpperCase(), sale.id)
  }
  for (const sale of sales) {
    if (!sale?.id || !sale.saleNo) continue
    const existingId = byNo.get(sale.saleNo.toUpperCase())
    if (existingId && existingId !== sale.id) {
      byId.delete(existingId)
    }
    byId.set(sale.id, sale)
    byNo.set(sale.saleNo.toUpperCase(), sale.id)
  }
  const next = [...byId.values()]
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))
    .slice(0, POS_SALES_RETENTION)
  writeList(POS_SALES_KEY, next)
  return next
}

/** Merge ledger master ke local (by id); master menang untuk status/total. */
export function mergePosSalesFromMaster(remote: PosSaleRecord[]): PosSaleRecord[] {
  const byId = new Map<string, PosSaleRecord>()
  for (const sale of loadPosSales()) {
    if (sale?.id) byId.set(sale.id, sale)
  }
  for (const sale of remote) {
    if (!sale?.id) continue
    byId.set(sale.id, { ...byId.get(sale.id), ...sale })
  }
  const next = [...byId.values()]
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)))
    .slice(0, POS_SALES_RETENTION)
  writeList(POS_SALES_KEY, next)
  return next
}

/**
 * Kode register perangkat ini (mis. "K1" master, "K2"/"K3" slave).
 * Ditetapkan owner per perangkat; bila belum ada, dibuat stabil sekali
 * dan disimpan. Kode inilah yang membuat nomor struk unik lintas perangkat
 * tanpa perlu menghubungi master saat offline.
 */
export function getRegisterCode(): string {
  try {
    const existing = localStorage.getItem(POS_REGISTER_CODE_KEY)
    if (existing) return existing
    const generated = `R${Math.random().toString(36).slice(2, 5).toUpperCase()}`
    localStorage.setItem(POS_REGISTER_CODE_KEY, generated)
    return generated
  } catch {
    return "RLOC"
  }
}

export function setRegisterCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 8) || "RLOC"
  try {
    localStorage.setItem(POS_REGISTER_CODE_KEY, normalized)
  } catch {
    // storage unavailable
  }
  return normalized
}

export function formatSaleNo(registerCode: string, day: string, seq: number): string {
  return `TRX-${registerCode}-${day}-${String(seq).padStart(4, "0")}`
}

type SaleSequenceState = Record<string, { day: string; seq: number }>

/**
 * Alokasi nomor struk anti-bentrok untuk topologi master–slave:
 *
 *   TRX-<KodeRegister>-<YYYYMMDD>-<seq 4 digit, per register per hari>
 *
 * - Setiap register mempunyai urutannya sendiri → slave A dan slave B tidak
 *   pernah menerbitkan nomor yang sama, termasuk saat master mati/offline.
 * - Counter disimpan persisten TERPISAH dari daftar penjualan (bukan
 *   dihitung dari list) sehingga cap retensi/penghapusan tidak membuat
 *   nomor berulang. Nomor dialokasikan sebelum transaksi ditulis: celah
 *   (gap) boleh terjadi, duplikat tidak.
 * - Saat sync, master memvalidasi keunikan (registerCode, saleNo) dan
 *   memakai `id` UUID record sebagai kunci kanonis.
 */
export function allocateSaleNo(registerCode: string, now = new Date()): string {
  const day = businessDate(now).replace(/-/g, "")
  let state: SaleSequenceState = {}
  try {
    state = JSON.parse(localStorage.getItem(POS_SALE_SEQUENCE_KEY) ?? "{}") as SaleSequenceState
  } catch {
    state = {}
  }
  const current = state[registerCode]
  const seq = current && current.day === day ? current.seq + 1 : 1
  state[registerCode] = { day, seq }
  try {
    localStorage.setItem(POS_SALE_SEQUENCE_KEY, JSON.stringify(state))
  } catch {
    // storage unavailable — nomor tetap diterbitkan dari state in-memory
  }
  return formatSaleNo(registerCode, day, seq)
}

export function loadCashMovements(): PosCashMovement[] {
  return readList<PosCashMovement>(POS_CASH_MOVEMENTS_KEY)
}

/** Ganti seluruh daftar kas masuk/keluar lokal (pemangkasan working set register). */
export function saveCashMovements(rows: PosCashMovement[]): void {
  writeList(POS_CASH_MOVEMENTS_KEY, rows)
}

export function appendCashMovement(movement: PosCashMovement): PosCashMovement[] {
  const next = [movement, ...loadCashMovements()].slice(0, 500)
  writeList(POS_CASH_MOVEMENTS_KEY, next)
  return next
}

/** Pindahkan pergerakan kas lokal dari shift yatim ke shift master yang dilanjutkan. */
export function remapCashMovementsShift(from: string, to: string): PosCashMovement[] {
  const rows = loadCashMovements()
  if (!rows.some((m) => m.shiftId === from)) return rows
  const next = rows.map((m) => (m.shiftId === from ? { ...m, shiftId: to } : m))
  writeList(POS_CASH_MOVEMENTS_KEY, next)
  return next
}

export function cashMovementTotals(movements: PosCashMovement[], shiftId: string): { cashIn: number; cashOut: number } {
  let cashIn = 0
  let cashOut = 0
  for (const m of movements) {
    if (m.shiftId !== shiftId) continue
    if (m.kind === "cash-in") cashIn += m.amount
    else cashOut += m.amount
  }
  return { cashIn, cashOut }
}
