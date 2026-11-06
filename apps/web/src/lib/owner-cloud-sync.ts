/**
 * Unggah bertahap dashboard owner.
 * Master menanya revisi di cloud, lalu mengirim hanya baris yang berubah.
 */

import { billOutstanding, loadApStore } from "@/lib/ap-store"
import { invoiceOutstanding, loadArStore } from "@/lib/ar-store"
import { businessDate } from "@/lib/business-day"
import { loadCashBankStore } from "@/lib/cash-bank-store"
import { postCloudRelayJson } from "@/lib/cloud-publish"
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"
import { loadCustomerStore } from "@/lib/customer-store"
import { buildIncomeStatement } from "@/lib/financial-statements"
import { loadGlStore } from "@/lib/gl-store"
import { loadGrStore } from "@/lib/gr-store"
import { listPublishedItems } from "@/lib/inventory-store"
import { loadMembers } from "@/lib/member-store"
import { loadMovementStore } from "@/lib/movement-store"
import {
  chunkOwnerCloudRows,
  diffOwnerCloudRows,
  ownerCloudAllowsDelete,
  type OwnerCloudCollection,
  type OwnerCloudRow,
  withOwnerCloudRev,
} from "@/lib/owner-cloud-delta"
import { netSaleTotal } from "@/lib/analytics-metrics"
import { loadPoStore, poStatusLabel, poTotal } from "@/lib/po-store"
import { loadPosSales } from "@/lib/pos-sales-store"
import { loadShiftHistory } from "@/lib/pos-security-store"
import { loadVendorStore } from "@/lib/vendor-store"

const MOVE_LABEL: Record<string, string> = {
  transfer_out: "Transfer keluar",
  transfer_in: "Transfer masuk",
  adjustment: "Penyesuaian",
  sales_out: "Penjualan",
  sales_return_in: "Retur jual",
  purchase_in: "Pembelian",
  purchase_out: "Retur beli",
  opening_balance: "Saldo awal",
  stock_reconcile: "Rekonsiliasi",
}

type Batch = {
  collection: OwnerCloudCollection
  month?: string
  rows: OwnerCloudRow[]
}

function monthOf(value: string | undefined): string | null {
  if (!value) return null
  const day = businessDate(value).slice(0, 7)
  return /^\d{4}-\d{2}$/.test(day) ? day : null
}

function groupByMonth(rows: OwnerCloudRow[], dateKey: string): Batch[] {
  const groups = new Map<string, OwnerCloudRow[]>()
  for (const row of rows) {
    const month = monthOf(String(row[dateKey] ?? ""))
    if (!month) continue
    const list = groups.get(month) ?? []
    list.push(row)
    groups.set(month, list)
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, grouped]) => ({ collection: "sales", month, rows: grouped }))
}

export function buildOwnerCloudBatches(): Batch[] {
  const currency = loadCurrencySettings().code || "IDR"
  const money = (n: number) => roundMoney(Math.max(0, n), { code: currency, locale: "" })

  const items = listPublishedItems().map((item) => {
    const qty = Number(item.quantity) || 0
    const lowAt = Number(item.lowStockThreshold) || 0
    const stockStatus = qty <= 0 ? "out" : qty <= lowAt ? "low" : "available"
    return withOwnerCloudRev({
      id: item.id,
      name: item.name,
      sku: item.sku,
      category: item.category || "",
      quantity: qty,
      price: money(Number(item.sellPrice) || 0),
      stockStatus,
      updatedAt: item.updatedAt,
    })
  })

  const parties = [
    ...loadVendorStore().vendors.map((row) =>
      withOwnerCloudRev({
        id: `v:${row.id}`,
        kind: "vendor",
        code: row.code,
        name: row.name,
        city: row.city || "",
        phone: row.phone || "",
        status: row.status,
      }),
    ),
    ...loadCustomerStore().customers.map((row) =>
      withOwnerCloudRev({
        id: `c:${row.id}`,
        kind: "customer",
        code: row.code,
        name: row.name,
        city: row.city || "",
        phone: row.phone || "",
        status: row.status,
      }),
    ),
    ...loadMembers().map((row) =>
      withOwnerCloudRev({
        id: `m:${row.id}`,
        kind: "member",
        code: row.code,
        name: row.name,
        city: "",
        phone: row.phone || "",
        status: row.status,
      }),
    ),
  ]

  const ar = loadArStore()
  const arNames = new Map(ar.customers.map((row) => [row.id, row.name]))
  const ap = loadApStore()
  const apNames = new Map(ap.vendors.map((row) => [row.id, row.name]))
  const finance: OwnerCloudRow[] = [
    ...loadCashBankStore().accounts.map((row) =>
      withOwnerCloudRev({
        id: `acct:${row.id}`,
        kind: "account",
        name: row.name,
        accountType: row.type,
        balance: money(Number(row.balance) || 0),
        status: row.status,
      }),
    ),
    ...ar.invoices
      .filter((row) => invoiceOutstanding(row) > 0 && row.status !== "draft")
      .map((row) =>
        withOwnerCloudRev({
          id: `ar:${row.id}`,
          kind: "ar",
          number: row.number,
          party: arNames.get(row.customerId) || "",
          issueDate: row.issueDate,
          dueDate: row.dueDate,
          outstanding: money(invoiceOutstanding(row)),
          status: row.status,
        }),
      ),
    ...ap.bills
      .filter((row) => billOutstanding(row) > 0 && row.status !== "draft")
      .map((row) =>
        withOwnerCloudRev({
          id: `ap:${row.id}`,
          kind: "ap",
          number: row.number,
          party: apNames.get(row.vendorId) || "",
          issueDate: row.issueDate,
          dueDate: row.dueDate,
          outstanding: money(billOutstanding(row)),
          status: row.status,
        }),
      ),
  ]
  try {
    const now = new Date()
    const report = buildIncomeStatement(loadGlStore(), {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      mode: "month",
    })
    finance.push(
      withOwnerCloudRev({
        id: "statement",
        kind: "statement",
        periodLabel: report.periodLabel,
        lines: report.lines.slice(0, 80).map((line) => ({
          label: line.label,
          amount: line.amount,
          role: line.role,
        })),
      }),
    )
  } catch {
    /* laporan kosong tidak menggagalkan unggahan lain */
  }

  const procurement = [
    ...loadPoStore().orders.map((row) =>
      withOwnerCloudRev({
        id: `po:${row.id}`,
        kind: "po",
        number: row.number,
        vendor: row.vendor,
        date: row.date,
        status: poStatusLabel(row.status),
        total: money(poTotal(row)),
      }),
    ),
    ...loadGrStore().receipts.map((row) =>
      withOwnerCloudRev({
        id: `gr:${row.id}`,
        kind: "gr",
        number: row.number,
        poNumber: row.poNumber,
        vendor: row.vendor,
        date: row.date,
        status: row.status,
      }),
    ),
  ]

  const sales = loadPosSales().map((row) =>
    withOwnerCloudRev({
      id: row.id,
      number: row.saleNo || row.id,
      completedAt: row.completedAt,
      total: money(netSaleTotal(row)),
      itemCount: Math.max(0, Math.round(Number(row.itemCount) || 0)),
      paymentMethod: row.paymentMethod || "",
      status: row.status,
      lines: (row.lines ?? []).map((line) => ({
        name: line.name || line.sku || "Item",
        qty: Math.max(0, Number(line.quantity) || 0),
        total: money(Number(line.lineTotal) || 0),
      })),
    }),
  )

  const movements = loadMovementStore().movements.map((row) =>
    withOwnerCloudRev({
      id: row.id,
      date: row.date,
      type: MOVE_LABEL[row.type] || row.type,
      name: row.name,
      sku: row.sku,
      quantity: Number(row.quantity) || 0,
      ref: row.refNumber || "",
    }),
  )

  const shifts = loadShiftHistory().map((row) =>
    withOwnerCloudRev({
      id: row.id,
      closedOn: businessDate(row.closedAt),
      closedAt: row.closedAt,
      cashierName: row.cashierName || row.cashierUsername || "",
      transactionCount: Math.max(0, Math.round(Number(row.transactionCount) || 0)),
      cashSalesTotal: money(Number(row.cashSalesTotal) || 0),
      variance: row.variance == null ? null : money(Number(row.variance) || 0),
    }),
  )

  const salesBatches = groupByMonth(sales, "completedAt").map((batch) => ({
    ...batch,
    collection: "sales" as const,
  }))
  const movementBatches = groupByMonth(movements, "date").map((batch) => ({
    ...batch,
    collection: "movements" as const,
  }))
  const shiftBatches = groupByMonth(shifts, "closedAt").map((batch) => ({
    ...batch,
    collection: "shifts" as const,
  }))

  return [
    { collection: "items", rows: items },
    { collection: "parties", rows: parties },
    { collection: "finance", rows: finance },
    { collection: "procurement", rows: procurement },
    ...salesBatches,
    ...movementBatches,
    ...shiftBatches,
  ]
}

async function pushBatch(
  batch: Batch,
  budget: { left: number },
  deadline: number,
): Promise<string | null> {
  if (budget.left <= 0 || Date.now() > deadline) return null
  const revs = await postCloudRelayJson({
    action: "owner-revs",
    collection: batch.collection,
    month: batch.month ?? "",
  })
  if (!revs.ok) return revs.message
  const remote = (revs.data.revs ?? {}) as Record<string, string>
  const allowDelete = ownerCloudAllowsDelete(batch.collection)
  const diff = diffOwnerCloudRows(batch.rows, remote, allowDelete)
  const upsertChunks = chunkOwnerCloudRows(diff.upserts)
  const deleteChunks = chunkOwnerCloudRows(diff.deleteIds)
  if (upsertChunks.length === 0 && deleteChunks.length === 0) return null
  const count = Math.max(upsertChunks.length, deleteChunks.length)
  for (let i = 0; i < count; i++) {
    if (budget.left <= 0 || Date.now() > deadline) return null
    budget.left -= 1
    const sent = await postCloudRelayJson({
      action: "owner-delta",
      collection: batch.collection,
      month: batch.month ?? "",
      upserts: upsertChunks[i] ?? [],
      deleteIds: deleteChunks[i] ?? [],
      allowDelete,
    })
    if (!sent.ok) return sent.message
  }
  return null
}

/**
 * Kirim selisih. `shift` memakai anggaran lebih besar agar tutup shift
 * sempat merapikan bulan berjalan sebelum master dimatikan.
 */
export async function syncOwnerCloud(mode: "interval" | "shift" = "interval"): Promise<string | null> {
  const budget = { left: mode === "shift" ? 400 : 8 }
  const deadline = Date.now() + (mode === "shift" ? 90_000 : 25_000)
  let batches: Batch[]
  try {
    batches = buildOwnerCloudBatches()
  } catch (error) {
    return error instanceof Error ? error.message : "Gagal menyiapkan data owner"
  }
  if (mode === "shift") {
    const month = businessDate(new Date()).slice(0, 7)
    batches = [
      ...batches.filter((batch) => batch.month === month),
      ...batches.filter((batch) => batch.month !== month),
    ]
  }
  for (const batch of batches) {
    if (budget.left <= 0 || Date.now() > deadline) return null
    const error = await pushBatch(batch, budget, deadline)
    if (error) return error
  }
  return null
}
