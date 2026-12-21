/**
 * Ledger riwayat shift kasir untuk owner/manager.
 * Menggabungkan histori lokal perangkat + shift tertutup/terbuka di master.
 */
import { isWithinPeriod, type PeriodRange } from "@/lib/period-range"
import { cashOutTransferBreakdown } from "@/lib/pos-cash-rules"
import { loadCashMovements, loadPosSales } from "@/lib/pos-sales-store"
import {
  loadShiftHistory,
  peekActiveShift,
  type ShiftHistoryEntry,
} from "@/lib/pos-security-store"
import type { MasterClosedShift } from "@/lib/pos-master-sync"

export type ShiftLedgerRow = {
  id: string
  /** needs-count = created by the master from an offline receipt, never counted (not "closed"). */
  status: "open" | "closed" | "needs-count"
  registerCode: string
  cashierUsername: string
  cashierName: string
  openedAt: string
  closedAt: string | null
  openingCash: number
  cashSales: number
  cashRefunds: number
  cashIn: number
  cashOut: number
  /** Rincian kas keluar yang disetor ke rekening (sudah termasuk di cashOut). */
  cashOutTransfers?: { label: string; amount: number }[]
  transactionCount: number
  expectedCash: number | null
  countedCash: number | null
  variance: number | null
  closedBy: string | null
  forceClose: boolean
  source: "master" | "local" | "both"
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function localMovementsFor(shiftId: string): { cashIn: number; cashOut: number } {
  let cashIn = 0
  let cashOut = 0
  for (const m of loadCashMovements()) {
    if (m.shiftId !== shiftId) continue
    if (m.kind === "cash-in") cashIn += Math.abs(m.amount)
    else cashOut += Math.abs(m.amount)
  }
  return { cashIn, cashOut }
}

function localTransfers(shiftId: string): { label: string; amount: number }[] {
  return cashOutTransferBreakdown(loadCashMovements(), shiftId).map(({ label, amount }) => ({ label, amount }))
}

function localSalesStats(shiftId: string): { count: number; cashSales: number } {
  let count = 0
  let cashSales = 0
  for (const sale of loadPosSales()) {
    if (sale.shiftId !== shiftId || sale.status !== "completed") continue
    count += 1
    if (String(sale.paymentMethod ?? "").toLowerCase() === "cash") {
      cashSales += Math.max(0, Number(sale.total) || 0)
    }
  }
  return { count, cashSales }
}

function fromLocalHistory(entry: ShiftHistoryEntry): ShiftLedgerRow {
  const moves = localMovementsFor(entry.id)
  const sales = localSalesStats(entry.id)
  const cashIn = (entry.priorCashIn ?? 0) + moves.cashIn
  const cashOut = (entry.priorCashOut ?? 0) + moves.cashOut
  const cashRefunds = entry.cashRefundTotal ?? 0
  const cashSales = entry.cashSalesTotal || sales.cashSales
  return {
    id: entry.id,
    status: "closed",
    registerCode: "",
    cashierUsername: entry.cashierUsername,
    cashierName: entry.cashierName,
    openedAt: entry.openedAt,
    closedAt: entry.closedAt,
    openingCash: entry.openingCash,
    cashSales,
    cashRefunds,
    cashIn,
    cashOut,
    cashOutTransfers: localTransfers(entry.id),
    transactionCount: entry.transactionCount || sales.count,
    expectedCash: entry.expectedCash,
    countedCash: entry.countedCash,
    variance: entry.variance,
    closedBy: entry.closedBy,
    forceClose: false,
    source: "local",
  }
}

function masterTransfers(raw: unknown): { label: string; amount: number }[] | null {
  if (!Array.isArray(raw)) return null
  return raw
    .map((t) => ({ label: String((t as { label?: unknown })?.label ?? ""), amount: num((t as { amount?: unknown })?.amount) }))
    .filter((t) => t.label && t.amount > 0)
}

function fromMaster(raw: MasterClosedShift, status: ShiftLedgerRow["status"]): ShiftLedgerRow {
  if (status === "needs-count") {
    // Never counted: no close time, no count, no variance (never a silent zero).
    return { ...fromMaster(raw, "open"), status, closedAt: null, countedCash: null, variance: null, closedBy: null }
  }
  const moves = localMovementsFor(raw.id)
  const sales = localSalesStats(raw.id)
  const cashSales = num(raw.serverCashSales, sales.cashSales)
  const cashRefunds = num(raw.serverCashRefunds, 0)
  const cashIn = num(raw.serverCashIn, moves.cashIn)
  const cashOut = num(raw.serverCashOut, moves.cashOut)
  const opening = num(raw.openingCash, 0)
  const expected =
    status === "closed"
      ? raw.expectedCash != null
        ? num(raw.expectedCash)
        : opening + cashSales - cashRefunds + cashIn - cashOut
      : opening + cashSales - cashRefunds + cashIn - cashOut
  return {
    id: raw.id,
    status,
    registerCode: String(raw.registerCode ?? ""),
    cashierUsername: String(raw.cashierUsername ?? ""),
    cashierName: String(raw.cashierName ?? raw.cashierUsername ?? "—"),
    openedAt: String(raw.openedAt ?? ""),
    closedAt: status === "closed" ? String(raw.closedAt ?? "") || null : null,
    openingCash: opening,
    cashSales,
    cashRefunds,
    cashIn,
    cashOut,
    cashOutTransfers: masterTransfers(raw.serverCashOutTransfers) ?? localTransfers(raw.id),
    transactionCount: num(raw.transactionCount, sales.count),
    expectedCash: status === "closed" || expected != null ? expected : null,
    countedCash: raw.countedCash == null ? null : num(raw.countedCash),
    variance: raw.variance == null ? null : num(raw.variance),
    closedBy: raw.closedByUsername ? String(raw.closedByUsername) : null,
    forceClose: Boolean(raw.forceClose),
    source: "master",
  }
}

/** Tampilkan selisih 0 untuk shift tanpa transaksi yang hanya salah hitung 0 vs modal. */
export function normalizeSpuriousOpeningVariance(row: ShiftLedgerRow): ShiftLedgerRow {
  if (
    row.status === "closed" &&
    row.openingCash > 0 &&
    row.cashSales === 0 &&
    row.cashRefunds === 0 &&
    row.cashIn === 0 &&
    row.cashOut === 0 &&
    row.countedCash === 0 &&
    row.variance != null &&
    Math.abs(row.variance + row.openingCash) < 1e-6
  ) {
    return {
      ...row,
      countedCash: row.openingCash,
      expectedCash: row.openingCash,
      variance: 0,
    }
  }
  return row
}

function mergeRow(preferred: ShiftLedgerRow, other: ShiftLedgerRow): ShiftLedgerRow {
  return {
    ...preferred,
    registerCode: preferred.registerCode || other.registerCode,
    cashierUsername: preferred.cashierUsername || other.cashierUsername,
    cashierName: preferred.cashierName || other.cashierName,
    openedAt: preferred.openedAt || other.openedAt,
    closedAt: preferred.closedAt ?? other.closedAt,
    openingCash: preferred.openingCash || other.openingCash,
    cashSales: Math.max(preferred.cashSales, other.cashSales),
    cashRefunds: Math.max(preferred.cashRefunds, other.cashRefunds),
    cashIn: Math.max(preferred.cashIn, other.cashIn),
    cashOut: Math.max(preferred.cashOut, other.cashOut),
    cashOutTransfers: (preferred.cashOutTransfers?.length ?? 0) > 0 ? preferred.cashOutTransfers : other.cashOutTransfers,
    transactionCount: Math.max(preferred.transactionCount, other.transactionCount),
    expectedCash: preferred.expectedCash ?? other.expectedCash,
    countedCash: preferred.countedCash ?? other.countedCash,
    variance: preferred.variance ?? other.variance,
    closedBy: preferred.closedBy ?? other.closedBy,
    forceClose: preferred.forceClose || other.forceClose,
    source: preferred.source === other.source ? preferred.source : "both",
  }
}

/** Gabungkan master + lokal (+ shift aktif perangkat ini). Master menang untuk angka tutup. */
export function buildShiftLedgerRows(input: {
  masterClosed?: MasterClosedShift[] | null
  masterOpen?: MasterClosedShift[] | null
  /** Klien jarak jauh: hanya data master, tanpa riwayat/shift aktif dari penyimpanan lokal. */
  masterOnly?: boolean
}): ShiftLedgerRow[] {
  const byId = new Map<string, ShiftLedgerRow>()

  for (const entry of input.masterOnly ? [] : loadShiftHistory()) {
    if (!entry?.id) continue
    byId.set(entry.id, fromLocalHistory(entry))
  }

  for (const raw of input.masterClosed ?? []) {
    if (!raw?.id) continue
    const next = fromMaster(raw, raw.status === "needs-count" ? "needs-count" : "closed")
    const prev = byId.get(raw.id)
    byId.set(raw.id, prev ? mergeRow(next, prev) : next)
  }

  for (const raw of input.masterOpen ?? []) {
    if (!raw?.id) continue
    const next = fromMaster(raw, "open")
    const prev = byId.get(raw.id)
    // Jangan turunkan status closed → open.
    if (prev?.status === "closed") {
      byId.set(raw.id, { ...prev, registerCode: prev.registerCode || next.registerCode, source: "both" })
      continue
    }
    byId.set(raw.id, prev ? mergeRow(next, prev) : next)
  }

  const active = input.masterOnly ? null : peekActiveShift()
  if (active?.id) {
    const moves = localMovementsFor(active.id)
    const sales = localSalesStats(active.id)
    const cashIn = (active.priorCashIn ?? 0) + moves.cashIn
    const cashOut = (active.priorCashOut ?? 0) + moves.cashOut
    const cashRefunds = active.cashRefundTotal ?? 0
    const cashSales = active.cashSalesTotal || sales.cashSales
    const localOpen: ShiftLedgerRow = {
      id: active.id,
      status: "open",
      registerCode: "",
      cashierUsername: active.cashierUsername,
      cashierName: active.cashierName,
      openedAt: active.openedAt,
      closedAt: null,
      openingCash: active.openingCash,
      cashSales,
      cashRefunds,
      cashIn,
      cashOut,
      transactionCount: active.transactionCount || sales.count,
      expectedCash: active.openingCash + cashSales - cashRefunds + cashIn - cashOut,
      countedCash: null,
      variance: null,
      closedBy: null,
      forceClose: false,
      source: "local",
    }
    const prev = byId.get(active.id)
    if (!prev || prev.status === "open") {
      byId.set(active.id, prev ? mergeRow(prev.source === "master" ? prev : localOpen, localOpen) : localOpen)
    }
  }

  return [...byId.values()]
    .map(normalizeSpuriousOpeningVariance)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "open" ? -1 : 1
      const aAt = a.closedAt || a.openedAt
      const bAt = b.closedAt || b.openedAt
      return String(bAt).localeCompare(String(aAt))
    })
}

export function filterShiftLedgerRows(
  rows: ShiftLedgerRow[],
  filters: {
    period?: PeriodRange | null
    cashier?: string
    status?: "all" | "open" | "closed"
    varianceOnly?: boolean
    search?: string
  },
): ShiftLedgerRow[] {
  const q = filters.search?.trim().toLowerCase() ?? ""
  return rows.filter((row) => {
    if (filters.status && filters.status !== "all" && row.status !== filters.status) return false
    if (filters.cashier && filters.cashier !== "all") {
      const key = filters.cashier.toLowerCase()
      if (
        row.cashierUsername.toLowerCase() !== key &&
        row.cashierName.toLowerCase() !== key
      ) {
        return false
      }
    }
    if (filters.varianceOnly) {
      if (row.variance == null || row.variance === 0) return false
    }
    if (filters.period) {
      const at = row.closedAt || row.openedAt
      if (!at || !isWithinPeriod(at, filters.period)) return false
    }
    if (q) {
      const hay = `${row.id} ${row.registerCode} ${row.cashierName} ${row.cashierUsername} ${row.closedBy ?? ""}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function summarizeShiftLedger(rows: ShiftLedgerRow[]): {
  total: number
  open: number
  closed: number
  withVariance: number
  absVariance: number
  shortVariance: number
  overVariance: number
} {
  let open = 0
  let closed = 0
  let withVariance = 0
  let absVariance = 0
  let shortVariance = 0
  let overVariance = 0
  for (const row of rows) {
    if (row.status === "open") open += 1
    else closed += 1
    if (row.variance != null && row.variance !== 0) {
      withVariance += 1
      absVariance += Math.abs(row.variance)
      if (row.variance < 0) shortVariance += row.variance
      else overVariance += row.variance
    }
  }
  return {
    total: rows.length,
    open,
    closed,
    withVariance,
    absVariance,
    shortVariance,
    overVariance,
  }
}

export function listShiftCashiers(rows: ShiftLedgerRow[]): { value: string; label: string }[] {
  const map = new Map<string, string>()
  for (const row of rows) {
    const key = row.cashierUsername || row.cashierName
    if (!key) continue
    if (!map.has(key.toLowerCase())) map.set(key.toLowerCase(), row.cashierName || key)
  }
  return [...map.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label))
}
