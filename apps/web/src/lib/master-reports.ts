/**
 * Klien baca langsung ke master untuk laporan & dasbor klien jarak jauh (tanpa cache lokal).
 * Semua fungsi melempar `MasterReadError` bila gagal, agar halaman bisa menampilkan penyebab yang tepat.
 */
import { ensureLanDeviceToken, loadLanDeviceToken, resolveLanApiBaseUrl } from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"
import { MasterReadError } from "@/lib/master-read"
import { coercePosSale, coerceSalesReportDigest, type SalesReportDigest } from "@/lib/pos-master-sync"
import type { PosSaleRecord } from "@/lib/pos-sales-store"
import type { CashBankAccount } from "@/lib/cash-bank-store"
import type { SalesCashierRow, SalesCategoryRow, SalesPaymentRow, SalesProductRow } from "@/lib/sales-report"

const MASTER_READ_TIMEOUT_MS = 12_000

async function masterHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {}
  const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
  if (token) headers["x-device-token"] = token
  Object.assign(headers, lanUserSessionHeaders())
  return headers
}

/** GET JSON dari master; melempar `MasterReadError` (status 0 = tidak terjangkau). */
export async function masterGet<T>(path: string): Promise<{ body: T; total: number | null }> {
  const base = resolveLanApiBaseUrl()
  if (!base) throw new MasterReadError(0)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MASTER_READ_TIMEOUT_MS)
  try {
    const res = await fetch(`${base}${path}`, { headers: await masterHeaders(), cache: "no-store", signal: controller.signal })
    if (!res.ok) throw new MasterReadError(res.status)
    const totalHeader = Number(res.headers.get("x-total-count"))
    return { body: (await res.json()) as T, total: Number.isFinite(totalHeader) && res.headers.has("x-total-count") ? totalHeader : null }
  } catch (error) {
    if (error instanceof MasterReadError) throw error
    throw new MasterReadError(0)
  } finally {
    clearTimeout(timer)
  }
}

export type BreakdownKind = "product" | "category" | "cashier" | "payment"

type BreakdownRowMap = {
  product: SalesProductRow
  category: Omit<SalesCategoryRow, "categoryName" | "groupId" | "groupName">
  cashier: SalesCashierRow
  payment: SalesPaymentRow
}

export type SalesBreakdown<K extends BreakdownKind> = {
  rows: Array<BreakdownRowMap[K]>
  total: number
  /** Server memotong pemindaian: angka bisa kurang dari sebenarnya. */
  partial: boolean
}

/** Rincian laporan penjualan dari master (retur sudah dikurangkan di hari retur). */
export async function fetchSalesBreakdown<K extends BreakdownKind>(
  by: K,
  input: { from: string; to: string; cashier?: string; paymentMethod?: string; limit?: number; offset?: number },
): Promise<SalesBreakdown<K>> {
  const params = new URLSearchParams({ by, from: input.from.slice(0, 10), to: input.to.slice(0, 10) })
  if (input.cashier?.trim()) params.set("cashier", input.cashier.trim())
  if (input.paymentMethod?.trim()) params.set("paymentMethod", input.paymentMethod.trim())
  if (input.limit) params.set("limit", String(input.limit))
  if (input.offset) params.set("offset", String(input.offset))
  const { body, total } = await masterGet<{ rows?: Array<BreakdownRowMap[K]>; total?: number; partial?: boolean }>(
    `/pos/sales/report-breakdown?${params.toString()}`,
  )
  const rows = Array.isArray(body.rows) ? body.rows : []
  const bodyTotal = Number(body.total)
  return { rows, total: total ?? (Number.isFinite(bodyTotal) ? bodyTotal : rows.length), partial: body.partial === true }
}

/** Akun Kas & Bank langsung dari master (di memori; untuk ringkasan saldo dasbor). */
export async function fetchCashBankAccounts(): Promise<CashBankAccount[]> {
  const rows: CashBankAccount[] = []
  for (let offset = 0; offset < 1000; offset += 200) {
    const { body } = await masterGet<CashBankAccount[]>(`/collections/cash_bank?kind=account&limit=200&offset=${offset}&count=0`)
    if (!Array.isArray(body)) break
    rows.push(...body)
    if (body.length < 200) break
  }
  return rows
}

/** Omzet/grafik/metode bayar dari master; melempar `MasterReadError` bila gagal (tanpa hitung ulang dari nota lokal). */
export async function fetchSalesDigestFromMaster(input: { from: string; to: string }): Promise<SalesReportDigest> {
  const params = new URLSearchParams({ from: input.from.slice(0, 10), to: input.to.slice(0, 10) })
  const { body } = await masterGet<Partial<SalesReportDigest>>(`/pos/sales/report-digest?${params.toString()}`)
  return coerceSalesReportDigest(body)
}

/** Satu halaman nota dari master (terbaru dulu); melempar `MasterReadError` bila gagal. */
export async function fetchSalesPageFromMaster(input: {
  limit: number
  offset: number
  status?: string
  from?: string
  to?: string
  q?: string
  shiftId?: string
  cashier?: string
  paymentMethod?: string
}): Promise<{ rows: PosSaleRecord[]; total: number }> {
  const params = new URLSearchParams({ limit: String(input.limit), offset: String(Math.max(0, input.offset)) })
  if (input.status) params.set("status", input.status)
  if (input.from) params.set("from", input.from.slice(0, 10))
  if (input.to) params.set("to", input.to.slice(0, 10))
  if (input.q?.trim()) params.set("q", input.q.trim())
  if (input.shiftId) params.set("shiftId", input.shiftId)
  if (input.cashier?.trim()) params.set("cashier", input.cashier.trim())
  if (input.paymentMethod?.trim()) params.set("paymentMethod", input.paymentMethod.trim())
  const { body, total } = await masterGet<Record<string, unknown>[]>(`/pos/sales?${params.toString()}`)
  const rows = (Array.isArray(body) ? body : []).map(coercePosSale).filter((s): s is PosSaleRecord => Boolean(s))
  return { rows, total: total ?? input.offset + rows.length }
}

/** Ringkasan stok (menipis/habis) dari master untuk dasbor. */
export async function fetchStockStatsFromMaster(): Promise<{ total: number; low: number; out: number; attentionIds: string[] }> {
  const { body } = await masterGet<{ total?: number; low?: number; out?: number; attentionIds?: string[] }>("/pos/catalog/stats")
  return {
    total: Number(body.total) || 0,
    low: Number(body.low) || 0,
    out: Number(body.out) || 0,
    attentionIds: Array.isArray(body.attentionIds) ? body.attentionIds : [],
  }
}
