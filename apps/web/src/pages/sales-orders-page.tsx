"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon, ClipboardListIcon, DownloadIcon, EllipsisVerticalIcon, PackageCheckIcon,
  PlusIcon, PrinterIcon, RotateCcwIcon, Trash2Icon, TruckIcon, XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import { createResourceColumnHelper, ResourceColumnHeader, ResourceDataTable, resourceBaseColumns } from "@/components/resource-data-table"
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { pageSlice } from "@/lib/table-page"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import { CURRENCY_OPTIONS, CURRENCY_SETTINGS_EVENT, CURRENCY_SETTINGS_KEY, loadCurrencySettings, type CurrencyCode, type CurrencySettings } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventoryAsync,
  loadInventoryRowsByIds,
  type InventoryItem,
} from "@/lib/inventory-store"
import { LEAD_STORAGE_KEY, type Lead } from "@/lib/lead-store"
import { loadQuotationStore, QUOTATION_STORAGE_KEY, suggestedSellPrice, type SalesQuotation } from "@/lib/quotation-store"
import {
  canCancelSalesOrder, canCompleteSalesOrder, canConfirmSalesOrder, canEditSalesOrder, canFulfillSalesOrder,
  cancelSalesOrder, completeSalesOrder, confirmSalesOrder, createSalesOrder, deleteSalesOrder,
  formatSalesOrderMoney, lineStockItem, listLeadsForSalesOrder, loadSalesOrderStore, markDelivered,
  markQuotationConverted, nextSalesOrderNumber, orderLinesFromQuotation, persistSalesOrderStore,
  reopenSalesOrder, SALES_ORDER_OWNERS, SALES_ORDER_STATUSES, SALES_ORDER_STORAGE_KEY, PAYMENT_STATUSES,
  paymentStatusLabel, salesOrderLineTotal, salesOrderStatusLabel, salesOrderTotal, salesOrderTotals,
  sortSalesOrdersNewestFirst, summarizeSalesOrders, updateFulfillment, updateSalesOrder,
  type PaymentStatus, type SalesOrder, type SalesOrderStatus, type SalesOrderStore,
} from "@/lib/sales-order-store"
import { downloadCsv } from "@/lib/valuation-store"
import { cn } from "@/lib/utils"
import { blankAs } from "@/lib/form-defaults"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<SalesOrder>()
const NONE_QT = "__none__"

type LineForm = { key: string; id?: string; itemId?: string; sku?: string; description: string; quantity: string; unit: string; unitPrice: string; discountPercent: string; deliveredQty: string }
type FormState = {
  number: string; customerName: string; company: string; quotationId: string; date: string; deliveryDate: string
  owner: string; paymentStatus: PaymentStatus; currency: CurrencyCode; discountPercent: string; taxPercent: string
  shippingAddress: string; notes: string; lines: LineForm[]
}

function todayStr() { return businessDate(new Date()) }
function plusDays(s: string, d: number) { const dt = new Date(`${s.slice(0, 10)}T12:00:00`); if (Number.isNaN(dt.getTime())) return s; dt.setDate(dt.getDate() + d); return businessDate(dt) }
/** A blank line quantity saves as 1 (the value the form used to pre-fill). */
const DEFAULT_LINE_QTY = "1"
function emptyLine(): LineForm { return { key: `line_${Math.random().toString(36).slice(2, 9)}`, description: "", quantity: "", unit: "pcs", unitPrice: "", discountPercent: "", deliveredQty: "0" } }
function emptyForm(currency: CurrencyCode, number = ""): FormState {
  const date = todayStr()
  return { number, customerName: "", company: "", quotationId: NONE_QT, date, deliveryDate: plusDays(date, 7), owner: SALES_ORDER_OWNERS[0], paymentStatus: "unpaid", currency, discountPercent: "", taxPercent: "11", shippingAddress: "", notes: "", lines: [emptyLine()] }
}
function money(n: number, c: CurrencyCode) { return formatSalesOrderMoney(n, c) }
function truncateLabel(text: string, max = 36) { const t = text.trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t }

function StatusBadge({ status }: { status: SalesOrderStatus }) {
  const cls = status === "completed" || status === "delivered" ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
    : status === "confirmed" ? "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400"
    : status === "partially_delivered" ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
    : status === "cancelled" ? "border-destructive/30 bg-destructive/10 text-destructive" : ""
  return <Badge variant={status === "draft" ? "secondary" : "outline"} className={cn("px-1.5", cls)}>{salesOrderStatusLabel(status)}</Badge>
}

function PrintDoc({ order }: { order: SalesOrder }) {
  const totals = salesOrderTotals(order)
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Konfirmasi Pesanan Penjualan" subtitle={`${order.number} · ${salesOrderStatusLabel(order.status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Pesanan Penjualan</p>
            <p className="text-xl font-semibold">{order.number}</p>
            <p className="text-xs text-muted-foreground">Tanggal: {order.date} · Pengiriman: {order.deliveryDate}</p>
            {order.quotationNumber ? <p className="text-xs text-muted-foreground">Penawaran asal: {order.quotationNumber}</p> : null}
            <p className="text-xs text-muted-foreground">Pembayaran: {paymentStatusLabel(order.paymentStatus)}</p>
          </div>
          <div className="text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Pelanggan</p>
            <p className="font-semibold">{order.company || order.customerName || "—"}</p>
            {order.company && order.customerName ? <p>{order.customerName}</p> : null}
            {order.shippingAddress ? <p className="text-xs whitespace-pre-line text-muted-foreground">{order.shippingAddress}</p> : null}
          </div>
        </div>
        <table className="w-full border-collapse">
          <thead><tr className="border-b-2 text-left text-xs tracking-wide uppercase"><th className="py-2 pr-2">#</th><th className="py-2 pr-2">Deskripsi</th><th className="py-2 pr-2 text-right">Qty</th><th className="py-2 pr-2">Satuan</th><th className="py-2 pr-2 text-right">Harga satuan</th><th className="py-2 pr-2 text-right">Disk. %</th><th className="py-2 text-right">Jumlah</th></tr></thead>
          <tbody>{order.lines.map((l, i) => (
            <tr key={l.id} className="border-b align-top"><td className="py-2 pr-2 tabular-nums">{i + 1}</td><td className="py-2 pr-2"><span className="font-medium">{l.description}</span>{l.sku ? <span className="block text-xs text-muted-foreground">{l.sku}</span> : null}</td><td className="py-2 pr-2 text-right tabular-nums">{l.quantity}</td><td className="py-2 pr-2">{l.unit}</td><td className="py-2 pr-2 text-right tabular-nums">{money(l.unitPrice, order.currency)}</td><td className="py-2 pr-2 text-right tabular-nums">{l.discountPercent || 0}%</td><td className="py-2 text-right tabular-nums">{money(salesOrderLineTotal(l), order.currency)}</td></tr>
          ))}</tbody>
        </table>
        <div className="ms-auto flex w-72 flex-col gap-1">
          <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums">{money(totals.subtotal, order.currency)}</span></div>
          {totals.discountAmount > 0 ? <div className="flex justify-between"><span className="text-muted-foreground">Diskon ({order.discountPercent}%)</span><span className="tabular-nums">−{money(totals.discountAmount, order.currency)}</span></div> : null}
          {totals.taxAmount > 0 ? <div className="flex justify-between"><span className="text-muted-foreground">Pajak / PPN ({order.taxPercent}%)</span><span className="tabular-nums">{money(totals.taxAmount, order.currency)}</span></div> : null}
          <div className="flex justify-between border-t pt-2 text-base font-semibold"><span>Total akhir</span><span className="tabular-nums">{money(totals.total, order.currency)}</span></div>
          <p className="text-xs text-muted-foreground">Mata uang: {order.currency} · Permintaan kirim {order.deliveryDate}</p>
        </div>
        {order.notes ? <div><p className="font-semibold">Catatan</p><p className="whitespace-pre-line">{order.notes}</p></div> : null}
        <p className="text-xs text-muted-foreground">Surat Jalan dan faktur piutang adalah langkah terpisah — konfirmasi ini tidak menagih pelanggan.</p>
        <div className="mt-4 flex items-end justify-between gap-6 text-xs text-muted-foreground"><p>Disiapkan oleh {order.owner || "—"}</p><div className="w-56 text-center"><div className="mb-10 border-b" /><p>Tanda terima pelanggan (tanda tangan / tanggal)</p></div></div>
      </div>
    </div>
  )
}

export function SalesOrdersPage() {
  const tx = useTx()
  const [store, setStore] = useState<SalesOrderStore>({ orders: [] })
  const [leads, setLeads] = useState<Lead[]>([])
  const [quotations, setQuotations] = useState<SalesQuotation[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(() => loadCurrencySettings())
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm("USD"))
  const [picker, setPicker] = useState("")
  const [printing, setPrinting] = useState<SalesOrder | null>(null)

  function refreshSources() {
    setLeads(listLeadsForSalesOrder())
    try { setQuotations(loadQuotationStore().quotations) } catch { setQuotations([]) }
  }
  useEffect(() => { setStore(loadSalesOrderStore()); refreshSources(); setCurrencySettings(loadCurrencySettings()) }, [])
  // Inventory only when create/edit sheet is open — picker already defers; keep array for stock hints + suggested price.
  useEffect(() => {
    if (!sheetOpen) {
      setInventoryItems([])
      return
    }
    let cancelled = false
    const load = () => {
      void loadInventoryAsync().then((items) => {
        if (!cancelled) setInventoryItems(items)
      })
    }
    load()
    const onInventory = () => load()
    const onStorage = (e: StorageEvent) => {
      if (e.key === INVENTORY_STORAGE_KEY || e.key === null) load()
    }
    window.addEventListener(INVENTORY_UPDATED_EVENT, onInventory)
    window.addEventListener("storage", onStorage)
    return () => {
      cancelled = true
      window.removeEventListener(INVENTORY_UPDATED_EVENT, onInventory)
      window.removeEventListener("storage", onStorage)
    }
  }, [sheetOpen])
  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const onStorage = (e: StorageEvent) => {
      if (e.key === CURRENCY_SETTINGS_KEY || e.key === null) refreshCurrency()
      if (e.key === LEAD_STORAGE_KEY || e.key === null) setLeads(listLeadsForSalesOrder())
      if (e.key === QUOTATION_STORAGE_KEY || e.key === null) { try { setQuotations(loadQuotationStore().quotations) } catch { /* keep */ } }
      if (e.key === SALES_ORDER_STORAGE_KEY || e.key === null) setStore(loadSalesOrderStore())
    }
    const onAfterPrint = () => setPrinting(null)
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    window.addEventListener("afterprint", onAfterPrint)
    return () => { window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency); window.removeEventListener("storage", onStorage); window.removeEventListener("afterprint", onAfterPrint) }
  }, [])

  const summary = useMemo(() => summarizeSalesOrders(store.orders), [store.orders])
  const sorted = useMemo(() => sortSalesOrdersNewestFirst(store.orders), [store.orders])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase(); if (!q) return sorted
    return sorted.filter((o) => [o.number, o.customerName, o.company, o.quotationNumber ?? "", o.leadName ?? "", o.owner, salesOrderStatusLabel(o.status), paymentStatusLabel(o.paymentStatus), o.notes ?? ""].join(" ").toLowerCase().includes(q) || o.lines.some((l) => l.description.toLowerCase().includes(q) || (l.sku ?? "").toLowerCase().includes(q)))
  }, [sorted, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (o) => o.status), [queryFiltered])
  const filtered = useMemo(() => queryFiltered.filter((o) => statusFilters.length === 0 || statusFilters.includes(o.status)), [queryFiltered, statusFilters])
  const pageRows = useMemo(() => pageSlice(filtered, pagination), [filtered, pagination])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const convertibleQuotations = useMemo(() => {
    const used = new Set(store.orders.filter((o) => o.id !== editingId).map((o) => o.quotationId).filter(Boolean))
    return quotations.filter((q) => (q.status === "accepted" && !used.has(q.id)) || q.id === form.quotationId)
  }, [quotations, store.orders, editingId, form.quotationId])
  const selectedQuotation = form.quotationId !== NONE_QT ? quotations.find((q) => q.id === form.quotationId) ?? null : null

  const formTotals = useMemo(() => salesOrderTotals({
    currency: form.currency, discountPercent: Number(form.discountPercent) || 0, taxPercent: Number(form.taxPercent) || 0,
    lines: form.lines.map((l) => ({ id: l.key, itemId: l.itemId, sku: l.sku, description: l.description, quantity: Number(blankAs(l.quantity, DEFAULT_LINE_QTY)) || 0, unit: l.unit, unitPrice: parseNominalInput(l.unitPrice) || 0, discountPercent: Number(l.discountPercent) || 0, deliveredQty: Number(l.deliveredQty) || 0 })),
  }), [form])

  const editingOrder = editingId ? store.orders.find((o) => o.id === editingId) ?? null : null
  const isDraftEdit = !editingOrder || canEditSalesOrder(editingOrder)
  const canFulfill = Boolean(editingOrder && canFulfillSalesOrder(editingOrder))
  const formReadOnly = Boolean(editingOrder && !isDraftEdit && !canFulfill)
  const customerOptions = useMemo(() => [...new Set([...leads.map((l) => l.company).filter(Boolean), ...quotations.map((q) => q.company).filter(Boolean), ...store.orders.map((o) => o.company).filter(Boolean)])], [leads, quotations, store.orders])
  const contactOptions = useMemo(() => [...new Set([...leads.map((l) => l.contactPerson).filter(Boolean), ...quotations.map((q) => q.customerName).filter(Boolean), ...store.orders.map((o) => o.customerName).filter(Boolean)])], [leads, quotations, store.orders])

  function commit(next: SalesOrderStore) { setStore(next); persistSalesOrderStore(next) }
  function resetForm() { setForm(emptyForm(currencySettings.code, nextSalesOrderNumber(store.orders))); setEditingId(null); setPicker("") }
  function onSheetOpenChange(open: boolean) { setSheetOpen(open); if (!open) resetForm() }
  function openCreate() { setEditingId(null); refreshSources(); setForm(emptyForm(currencySettings.code, nextSalesOrderNumber(store.orders))); setSheetOpen(true) }
  function openEdit(o: SalesOrder) {
    refreshSources(); setEditingId(o.id)
    setForm({
      number: o.number, customerName: o.customerName, company: o.company, quotationId: o.quotationId ?? NONE_QT,
      date: o.date, deliveryDate: o.deliveryDate, owner: o.owner, paymentStatus: o.paymentStatus, currency: o.currency,
      discountPercent: String(o.discountPercent), taxPercent: String(o.taxPercent), shippingAddress: o.shippingAddress ?? "", notes: o.notes ?? "",
      lines: o.lines.length ? o.lines.map((l) => ({ key: l.id, id: l.id, itemId: l.itemId, sku: l.sku, description: l.description, quantity: String(l.quantity), unit: l.unit, unitPrice: formatNominalDisplay(l.unitPrice), discountPercent: String(l.discountPercent), deliveredQty: String(l.deliveredQty) })) : [emptyLine()],
    })
    setSheetOpen(true)
  }

  function onQuotationChange(quotationId: string) {
    setForm((prev) => {
      if (quotationId === NONE_QT) return { ...prev, quotationId }
      const q = quotations.find((x) => x.id === quotationId); if (!q) return { ...prev, quotationId }
      const lines = orderLinesFromQuotation(q).map((l) => ({ key: l.id, id: l.id, itemId: l.itemId, sku: l.sku, description: l.description, quantity: String(l.quantity), unit: l.unit, unitPrice: formatNominalDisplay(l.unitPrice), discountPercent: String(l.discountPercent), deliveredQty: "0" }))
      return { ...prev, quotationId, customerName: q.customerName || prev.customerName, company: q.company || prev.company, owner: q.owner || prev.owner, currency: q.currency, discountPercent: String(q.discountPercent), taxPercent: String(q.taxPercent), notes: q.notes ?? prev.notes, lines: lines.length ? lines : prev.lines }
    })
  }

  function addInventoryItem(itemId: string) {
    const item =
      inventoryItems.find((i) => i.id === itemId) ??
      loadInventoryRowsByIds<InventoryItem>([itemId])[0]
    if (!item) return
    const price = suggestedSellPrice(item)
    setForm((prev) => {
      const nl: LineForm = { key: `line_${Math.random().toString(36).slice(2, 9)}`, itemId: item.id, sku: item.sku, description: item.name, quantity: "", unit: item.unit, unitPrice: price ? formatNominalDisplay(price) : "", discountPercent: "", deliveredQty: "0" }
      const blank = prev.lines.length === 1 && !prev.lines[0].description.trim()
      return { ...prev, lines: blank ? [nl] : [...prev.lines, nl] }
    })
    setPicker("")
    if (!price) toast.message(`${item.name} belum punya harga jual POS — isi harga satuan manual`)
  }
  function updateLine(key: string, patch: Partial<Omit<LineForm, "key">>) { setForm((p) => ({ ...p, lines: p.lines.map((l) => l.key === key ? { ...l, ...patch } : l) })) }

  function onSave(e: FormEvent) {
    e.preventDefault()
    if (!editingId) {
      if (store.orders.some((o) => o.number.trim().toLowerCase() === form.number.trim().toLowerCase())) { toast.error("Nomor pesanan penjualan sudah ada"); return }
      const created = createSalesOrder({
        number: form.number, date: form.date, deliveryDate: form.deliveryDate, customerName: form.customerName, company: form.company,
        quotationId: selectedQuotation?.id, quotationNumber: selectedQuotation?.number,
        leadId: selectedQuotation?.leadId ?? editingOrder?.leadId, leadName: selectedQuotation?.leadName ?? editingOrder?.leadName,
        owner: form.owner, paymentStatus: form.paymentStatus, currency: form.currency,
        discountPercent: Number(form.discountPercent) || 0, taxPercent: Number(form.taxPercent) || 0, shippingAddress: form.shippingAddress, notes: form.notes,
        lines: form.lines.map((l) => ({ id: l.id, itemId: l.itemId, sku: l.sku, description: l.description, quantity: Number(blankAs(l.quantity, DEFAULT_LINE_QTY)) || 0, unit: l.unit || "pcs", unitPrice: parseNominalInput(l.unitPrice) || 0, discountPercent: Number(l.discountPercent) || 0 })),
      })
      if ("error" in created) { toast.error(created.error); return }
      commit({ orders: [created, ...store.orders] })
      if (selectedQuotation) { markQuotationConverted(selectedQuotation.id); try { setQuotations(loadQuotationStore().quotations) } catch { /* ignore */ } toast.success(`Pesanan penjualan dibuat dari ${selectedQuotation.number}`) } else toast.success("Pesanan penjualan dibuat")
    } else if (isDraftEdit) {
      const result = updateSalesOrder(store, editingId, {
        number: form.number, date: form.date, deliveryDate: form.deliveryDate, customerName: form.customerName, company: form.company,
        quotationId: selectedQuotation?.id ?? editingOrder?.quotationId, quotationNumber: selectedQuotation?.number ?? editingOrder?.quotationNumber,
        leadId: selectedQuotation?.leadId ?? editingOrder?.leadId, leadName: selectedQuotation?.leadName ?? editingOrder?.leadName,
        owner: form.owner, paymentStatus: form.paymentStatus, currency: form.currency,
        discountPercent: Number(form.discountPercent) || 0, taxPercent: Number(form.taxPercent) || 0, shippingAddress: form.shippingAddress, notes: form.notes,
        lines: form.lines.map((l) => ({ id: l.id, itemId: l.itemId, sku: l.sku, description: l.description, quantity: Number(blankAs(l.quantity, DEFAULT_LINE_QTY)) || 0, unit: l.unit || "pcs", unitPrice: parseNominalInput(l.unitPrice) || 0, discountPercent: Number(l.discountPercent) || 0 })),
      })
      if ("error" in result) { toast.error(result.error); return }
      commit(result); toast.success("Pesanan penjualan diperbarui")
    } else if (canFulfill && editingOrder) {
      const map: Record<string, number> = {}
      for (const l of form.lines) if (l.id) map[l.id] = Number(l.deliveredQty) || 0
      const wasApplied = editingOrder.fulfillmentApplied
      const result = updateFulfillment(store, editingId, map, form.paymentStatus)
      if ("error" in result) { toast.error(result.error); return }
      commit(result); refreshSources()
      const next = result.orders.find((o) => o.id === editingId)
      if (next?.status === "delivered" && next.fulfillmentApplied && !wasApplied) toast.success("Terkirim — stok dipotong dan mutasi penjualan dicatat")
      else toast.success("Fulfillment updated")
      if (next) openEdit(next)
      return
    } else { toast.error("Pesanan penjualan ini tidak bisa diubah"); return }
    setSheetOpen(false); resetForm()
  }

  function run(id: string, action: (s: SalesOrderStore, i: string) => SalesOrderStore | { error: string }, ok: string): boolean {
    const result = action(store, id)
    if ("error" in result) { toast.error(result.error); return false }
    commit(result); refreshSources(); toast.success(ok)
    const next = result.orders.find((o) => o.id === id)
    if (next && editingId === id) openEdit(next)
    return true
  }
  const onConfirm = (id: string) => run(id, confirmSalesOrder, "Pesanan penjualan dikonfirmasi")
  const onDelivered = (id: string) => run(id, markDelivered, "Terkirim — stok dipotong dan mutasi penjualan dicatat")
  const onComplete = (id: string) => run(id, completeSalesOrder, "Pesanan penjualan selesai")
  const onCancel = (id: string) => run(id, cancelSalesOrder, "Pesanan penjualan dibatalkan")
  const onReopen = (id: string) => run(id, reopenSalesOrder, "Pesanan penjualan dibuka lagi")
  function onDelete(id: string) { const r = deleteSalesOrder(store, id); if ("error" in r) { toast.error(r.error); return } commit(r); toast.success("Pesanan penjualan dihapus") }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) { const r = deleteSalesOrder(next, id); if ("error" in r) continue; next = r; removed++ }
    commit(next)
    if (!removed) { toast.error("Tidak ada pesanan penjualan yang bisa dihapus (yang selesai/terkirim disimpan)"); return }
    toast.success(`${removed} pesanan penjualan dihapus`)
  }
  async function onPrint(o: SalesOrder) {
    if (sheetOpen) onSheetOpenChange(false)
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrinting(o))
    toast.message("Membuka dialog cetak…", { description: `${o.number} — konfirmasi pesanan.` })
    const result = await printPrintRootAfterPaint({
      title: `Pesanan ${o.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrinting(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrinting(null), 800)
    }
  }
  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(`sales-orders-${stamp}.csv`, ["Number", "Date", "Delivery Date", "Customer", "Company", "Quotation", "Status", "Payment", "Owner", "Currency", "Subtotal", "Discount", "Tax", "Total"],
      sorted.map((o) => { const t = salesOrderTotals(o); return [o.number, o.date, o.deliveryDate, o.customerName, o.company, o.quotationNumber ?? "", salesOrderStatusLabel(o.status), paymentStatusLabel(o.paymentStatus), o.owner, o.currency, t.subtotal, t.discountAmount, t.taxAmount, t.total] }), { title: "Pesanan Penjualan" })
    toast.success(`Semua ${sorted.length} pesanan penjualan diekspor`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<SalesOrder>(),
    columnHelper.accessor("number", { header: ({ column }) => <ResourceColumnHeader column={column} title="No. Pesanan" />, cell: ({ row }) => <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.number}</button> }),
    columnHelper.display({ id: "customer", header: ({ column }) => <ResourceColumnHeader column={column} title="Pelanggan" />, cell: ({ row }) => (
      <div className="flex min-w-40 flex-col gap-0.5"><span className="font-medium">{row.original.company || row.original.customerName || "—"}</span>{row.original.company && row.original.customerName ? <span className="text-xs text-muted-foreground">{row.original.customerName}</span> : null}{row.original.quotationNumber ? <span className="text-xs text-muted-foreground">Dari {row.original.quotationNumber}</span> : null}</div>
    ) }),
    columnHelper.accessor("date", { header: ({ column }) => <ResourceColumnHeader column={column} title="Tanggal" />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span> }),
    columnHelper.accessor("deliveryDate", { header: ({ column }) => <ResourceColumnHeader column={column} title="Pengiriman" />, cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.deliveryDate)}</span> }),
    columnHelper.accessor("status", { header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />, cell: ({ row }) => <div className="flex flex-col items-start gap-1"><StatusBadge status={row.original.status} /><span className="text-xs text-muted-foreground">{paymentStatusLabel(row.original.paymentStatus)}</span></div> }),
    columnHelper.display({ id: "fulfillment", header: ({ column }) => <ResourceColumnHeader column={column} title="Terpenuhi" />, cell: ({ row }) => { const ordered = row.original.lines.reduce((s, l) => s + l.quantity, 0); const delivered = row.original.lines.reduce((s, l) => s + l.deliveredQty, 0); return <span className="tabular-nums text-muted-foreground">{delivered}/{ordered}</span> } }),
    columnHelper.display({ id: "total", header: ({ column }) => <ResourceColumnHeader column={column} title="Total" />, cell: ({ row }) => <span className="font-medium tabular-nums">{money(salesOrderTotal(row.original), row.original.currency)}</span> }),
    columnHelper.accessor("owner", { header: ({ column }) => <ResourceColumnHeader column={column} title="Pemilik" />, cell: ({ row }) => <span className="text-muted-foreground">{row.original.owner || "—"}</span> }),
    columnHelper.display({ id: "actions", cell: ({ row }) => { const o = row.original; return (
      <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}><EllipsisVerticalIcon /><span className="sr-only">Buka menu</span></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => openEdit(o)}>{canEditSalesOrder(o) || canFulfillSalesOrder(o) ? "Ubah / penuhi" : "Lihat detail"}</DropdownMenuItem>
        <DropdownMenuItem onClick={() => onPrint(o)}><PrinterIcon className="size-3.5" />Cetak konfirmasi</DropdownMenuItem>
        {canConfirmSalesOrder(o) ? <DropdownMenuItem onClick={() => onConfirm(o.id)}><CheckCircle2Icon className="size-3.5" />Konfirmasi</DropdownMenuItem> : null}
        {o.status === "confirmed" || o.status === "partially_delivered" ? <DropdownMenuItem onClick={() => onDelivered(o.id)}><TruckIcon className="size-3.5" />Tandai terkirim</DropdownMenuItem> : null}
        {canCompleteSalesOrder(o) ? <DropdownMenuItem onClick={() => onComplete(o.id)}><PackageCheckIcon className="size-3.5" />Selesaikan</DropdownMenuItem> : null}
        {o.status === "cancelled" || o.status === "completed" ? <DropdownMenuItem onClick={() => onReopen(o.id)}><RotateCcwIcon className="size-3.5" />Buka lagi</DropdownMenuItem> : null}
        {canCancelSalesOrder(o) ? <DropdownMenuItem onClick={() => onCancel(o.id)}><XCircleIcon className="size-3.5" />Batal</DropdownMenuItem> : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={o.status === "completed" || o.fulfillmentApplied} onClick={() => onDelete(o.id)}>Hapus</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
    ) } }),
  ]), [store.orders]) // eslint-disable-line react-hooks/exhaustive-deps

  const cards = [
    { label: "Pesanan Bulan Ini", value: String(summary.thisMonthCount), hint: `${money(summary.thisMonthValue, currencySettings.code)} dipesan`, icon: ClipboardListIcon },
    { label: "Nilai Pesanan Terbuka", value: money(summary.openValue, currencySettings.code), hint: `${summary.openCount} dikonfirmasi / terkirim sebagian`, icon: CheckCircle2Icon },
    { label: "Menunggu Pengiriman", value: String(summary.awaitingDeliveryCount), hint: "Dikonfirmasi atau terkirim sebagian", icon: TruckIcon },
    { label: "Terkirim Bulan Ini", value: money(summary.deliveredThisMonthValue, currencySettings.code), hint: `${summary.deliveredThisMonthCount} terkirim / selesai`, icon: PackageCheckIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className={cn("@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0", printing && "print:hidden")}>
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div><h2 className="text-lg font-semibold tracking-tight">{tx("Sales Orders", "Pesanan Penjualan")}</h2><p className="text-sm text-muted-foreground">{tx("Confirmed customer orders, fulfillment, and delivery — offline in localStorage.", "Pesanan pelanggan terkonfirmasi, pemenuhan, dan pengiriman — offline di penyimpanan lokal.")}</p></div>
            <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />Ekspor CSV</Button><Button size="sm" onClick={openCreate}><PlusIcon />Pesanan penjualan baru</Button></div>
          </div>
          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {cards.map((c) => <Card key={c.label}><CardHeader className="pb-2"><CardDescription className="flex items-center gap-1.5"><c.icon className="size-3.5" />{c.label}</CardDescription><CardTitle className="text-2xl tabular-nums">{c.value}</CardTitle></CardHeader><CardContent><p className="text-sm text-muted-foreground">{c.hint}</p></CardContent></Card>)}
          </div>
          <div className="flex flex-col gap-3">
            <div><h3 className="text-base font-semibold tracking-tight">Pesanan</h3><p className="text-sm text-muted-foreground">Konversi penawaran yang diterima di panel, konfirmasi, lalu catat qty yang terkirim.</p></div>
            <ResourceDataTable data={pageRows} columns={columns} searchValue={query} onSearchChange={setQuery} searchPlaceholder="Cari nomor, pelanggan, perusahaan, penawaran, barang…" initialPageSize={25} pageSizes={[10, 25, 50, 100]} manualPagination rowCount={filtered.length} pagination={pagination} onPaginationChange={setPagination} batchEntityName="pesanan penjualan" onBatchDelete={onBulkDelete} addLabel="Pesanan penjualan baru" onAddClick={openCreate}
              filterSlot={<div className="flex flex-wrap items-center gap-2"><DataTableFacetedFilter title="Status" options={SALES_ORDER_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />{isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}</div>} />
          </div>
          <p className="text-xs text-muted-foreground">Pengiriman penuh memotong stok sekali dan mencatat mutasi penjualan; Surat Jalan &amp; faktur piutang adalah langkah berikutnya.</p>
        </div>
      </ShellMainContent>
      {printing ? <PrintDoc order={printing} /> : null}

      <CreateSheet open={sheetOpen} onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "Lihat pesanan penjualan" : canFulfill && !isDraftEdit ? "Penuhi pesanan penjualan" : "Ubah pesanan penjualan") : "Pesanan penjualan baru"}
        description={formReadOnly ? "Hanya lihat." : canFulfill && !isDraftEdit ? "Qty terkirim dan pembayaran." : "Header, penawaran, dan item."}
        footer={formReadOnly ? <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Tutup</Button> : <CreateSheetSubmit form="so-form"><PlusIcon />{editingId ? (canFulfill && !isDraftEdit ? "Simpan pemenuhan" : "Simpan perubahan") : "Buat pesanan penjualan"}</CreateSheetSubmit>}>
        <form id="so-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-number">Nomor</Label><Input id="so-number" className="min-w-0" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="SO-1008" disabled={!isDraftEdit} /></div>
            <div className="grid min-w-0 gap-2"><Label>Mata uang</Label><Select value={form.currency} onValueChange={(v) => setForm((p) => ({ ...p, currency: v as CurrencyCode }))} disabled={!isDraftEdit}><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger><SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">{CURRENCY_OPTIONS.map((o) => <SelectItem key={o.code} value={o.code}>{o.code}</SelectItem>)}</SelectContent></Select></div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label>Penawaran asal (hanya yang diterima)</Label>
            <Select value={form.quotationId} onValueChange={onQuotationChange} disabled={!isDraftEdit}>
              <SelectTrigger className="w-full min-w-0" title={selectedQuotation ? `${selectedQuotation.number} · ${selectedQuotation.company || selectedQuotation.customerName}` : undefined}><SelectValue placeholder="Tidak ada" /></SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]"><SelectItem value={NONE_QT}>Tidak ada</SelectItem>{convertibleQuotations.map((q) => <SelectItem key={q.id} value={q.id} title={`${q.number} · ${q.company || q.customerName}`}>{truncateLabel(`${q.number} · ${q.company || q.customerName}`)}</SelectItem>)}</SelectContent>
            </Select>
            {selectedQuotation ? <p className="truncate text-xs text-muted-foreground" title={`${selectedQuotation.number} · ${selectedQuotation.company || selectedQuotation.customerName}`}>{selectedQuotation.number} · {truncateLabel(selectedQuotation.company || selectedQuotation.customerName)} — prefills lines &amp; totals</p> : null}
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-company">Perusahaan</Label><Input id="so-company" value={form.company} onChange={(e) => setForm((p) => ({ ...p, company: e.target.value }))} placeholder="Nama perusahaan" disabled={!isDraftEdit} list={isDraftEdit ? "so-company-options" : undefined} /><datalist id="so-company-options">{customerOptions.map((n) => <option key={n} value={n} />)}</datalist></div>
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-customer">Nama pelanggan</Label><Input id="so-customer" value={form.customerName} onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))} placeholder="Narahubung" disabled={!isDraftEdit} list={isDraftEdit ? "so-customer-options" : undefined} /><datalist id="so-customer-options">{contactOptions.map((n) => <option key={n} value={n} />)}</datalist></div>
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-date">Tanggal pesanan</Label><Input id="so-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={!isDraftEdit} /></div>
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-delivery">Tanggal kirim</Label><Input id="so-delivery" type="date" value={form.deliveryDate} onChange={(e) => setForm((p) => ({ ...p, deliveryDate: e.target.value }))} disabled={!isDraftEdit} /></div>
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2"><Label htmlFor="so-owner">Pemilik</Label><Input id="so-owner" value={form.owner} onChange={(e) => setForm((p) => ({ ...p, owner: e.target.value }))} placeholder="Penanggung jawab" disabled={!isDraftEdit} list="so-owner-options" /><datalist id="so-owner-options">{SALES_ORDER_OWNERS.map((o) => <option key={o} value={o} />)}</datalist></div>
            <div className="grid min-w-0 gap-2"><Label>Pembayaran</Label><Select value={form.paymentStatus} onValueChange={(v) => setForm((p) => ({ ...p, paymentStatus: v as PaymentStatus }))} disabled={formReadOnly}><SelectTrigger className="w-full min-w-0"><SelectValue /></SelectTrigger><SelectContent>{PAYMENT_STATUSES.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent></Select><p className="truncate text-xs text-muted-foreground">Petunjuk manual — faktur piutang tetap di modul Keuangan.</p></div>
          </div>

          {editingOrder ? <div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Status</span><StatusBadge status={editingOrder.status} />{editingOrder.fulfillmentApplied ? <span className="truncate text-xs text-muted-foreground">Stok dipotong saat terkirim</span> : null}</div> : null}

          <div className="grid min-w-0 gap-2"><Label htmlFor="so-address">Alamat pengiriman</Label><Textarea id="so-address" className="max-h-20 min-w-0 resize-y overflow-y-auto" value={form.shippingAddress} onChange={(e) => setForm((p) => ({ ...p, shippingAddress: e.target.value }))} placeholder="Alamat pengiriman" rows={2} disabled={!isDraftEdit} /></div>
          <div className="grid min-w-0 gap-2"><Label htmlFor="so-notes">Catatan</Label><Textarea id="so-notes" className="max-h-20 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Catatan (opsional)" rows={2} disabled={!isDraftEdit} /></div>

          <div className="grid min-w-0 gap-3">
            <div className="flex items-center justify-between"><Label>Rincian barang</Label>{isDraftEdit ? <Button type="button" variant="outline" size="sm" onClick={() => setForm((p) => ({ ...p, lines: [...p.lines, emptyLine()] }))}><PlusIcon />Tambah baris</Button> : null}</div>
            {isDraftEdit ? <>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
                <InventoryProductPicker
                  className="min-w-0 flex-1"
                  value={picker}
                  onValueChange={setPicker}
                  placeholder="Cari nama / SKU…"
                />
                <Button type="button" variant="outline" className="shrink-0" disabled={!picker} onClick={() => addInventoryItem(picker)}>Tambah barang</Button>
              </div>
              <p className="truncate text-xs text-muted-foreground">Harga POS bila cocok; selain itu isi harga manual.</p>
            </> : null}

            {form.lines.map((line, index) => {
              const stockItem = lineStockItem({ itemId: line.itemId, sku: line.sku, description: line.description }, inventoryItems)
              const qtyNum = Number(blankAs(line.quantity, DEFAULT_LINE_QTY)) || 0
              const overStock = stockItem && qtyNum > stockItem.quantity
              return (
              <div key={line.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                <div className="flex min-w-0 items-center justify-between gap-2"><span className="min-w-0 truncate text-xs font-medium text-muted-foreground" title={line.sku || undefined}>Baris {index + 1}{line.sku ? ` · ${line.sku}` : ""}</span>{isDraftEdit && form.lines.length > 1 ? <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}><Trash2Icon className="size-3.5" /><span className="sr-only">Hapus baris</span></Button> : null}</div>
                <Input value={line.description} onChange={(e) => updateLine(line.key, { description: e.target.value })} placeholder="Barang atau deskripsi" disabled={!isDraftEdit} />
                <div className="grid grid-cols-4 gap-2 [&>*]:min-w-0">
                  <div className="grid min-w-0 gap-1.5"><Label className="text-xs">Qty</Label><Input type="number" min={0} step="any" inputMode="decimal" value={line.quantity} onChange={(e) => updateLine(line.key, { quantity: e.target.value })} placeholder={DEFAULT_LINE_QTY} disabled={!isDraftEdit} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Satuan</Label><Input value={line.unit} onChange={(e) => updateLine(line.key, { unit: e.target.value })} placeholder="pcs" disabled={!isDraftEdit} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Harga satuan</Label><AmountInput value={line.unitPrice} onValueChange={(unitPrice) => updateLine(line.key, { unitPrice })} placeholder="0" disabled={!isDraftEdit} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Disk. %</Label><Input type="number" min={0} max={100} step="any" inputMode="decimal" value={line.discountPercent} onChange={(e) => updateLine(line.key, { discountPercent: e.target.value })} placeholder="0" disabled={!isDraftEdit} /></div>
                </div>
                {canFulfill ? <div className="grid grid-cols-2 gap-2"><div className="grid gap-1.5"><Label className="text-xs">Delivered qty</Label><Input type="number" min={0} max={qtyNum || undefined} step="any" inputMode="decimal" value={line.deliveredQty} onChange={(e) => updateLine(line.key, { deliveredQty: e.target.value })} disabled={Boolean(editingOrder?.fulfillmentApplied)} /></div><p className="self-end truncate text-xs text-muted-foreground">Dipesan {qtyNum} {line.unit}</p></div> : null}
                <p className={cn("truncate text-xs tabular-nums", overStock ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")} title={stockItem ? `Stok ${stockItem.quantity} ${stockItem.unit}` : undefined}>
                  Total baris: {money(salesOrderLineTotal({ id: line.key, itemId: line.itemId, sku: line.sku, description: line.description, quantity: qtyNum, unit: line.unit, unitPrice: parseNominalInput(line.unitPrice) || 0, discountPercent: Number(line.discountPercent) || 0, deliveredQty: Number(line.deliveredQty) || 0 }), form.currency)}{stockItem ? `· Stok: ${stockItem.quantity}${overStock ? " — exceeds stock" : ""}` : "· Tidak cocok dengan stok"}
                </p>
              </div>
            )})}

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2"><Label htmlFor="so-discount">Diskon Global %</Label><Input id="so-discount" type="number" min={0} max={100} step="any" inputMode="decimal" value={form.discountPercent} onChange={(e) => setForm((p) => ({ ...p, discountPercent: e.target.value }))} placeholder="0" disabled={!isDraftEdit} /></div>
              <div className="grid min-w-0 gap-2"><Label htmlFor="so-tax">Pajak / PPN %</Label><Input id="so-tax" type="number" min={0} max={100} step="any" inputMode="decimal" value={form.taxPercent} onChange={(e) => setForm((p) => ({ ...p, taxPercent: e.target.value }))} disabled={!isDraftEdit} /><p className="truncate text-xs text-muted-foreground">PPN 11% bawaan · 0 = tanpa pajak</p></div>
            </div>
            <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Subtotal (setelah diskon baris)</span><span className="shrink-0 tabular-nums">{money(formTotals.subtotal, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Diskon global</span><span className="shrink-0 tabular-nums">−{money(formTotals.discountAmount, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Pajak ({form.taxPercent || 0}%)</span><span className="shrink-0 tabular-nums">{money(formTotals.taxAmount, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5 font-medium"><span>Total akhir</span><span className="shrink-0 tabular-nums">{money(formTotals.total, form.currency)}</span></div>
            </div>
          </div>

          {editingId && editingOrder ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => onPrint(editingOrder)}><PrinterIcon />Cetak</Button>
              {canConfirmSalesOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onConfirm(editingId)}><CheckCircle2Icon />Konfirmasi</Button> : null}
              {editingOrder.status === "confirmed" || editingOrder.status === "partially_delivered" ? <Button type="button" variant="outline" size="sm" onClick={() => onDelivered(editingId)}><TruckIcon />Tandai terkirim</Button> : null}
              {canCompleteSalesOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onComplete(editingId)}><PackageCheckIcon />Selesaikan</Button> : null}
              {editingOrder.status === "cancelled" || editingOrder.status === "completed" ? <Button type="button" variant="outline" size="sm" onClick={() => onReopen(editingId)}><RotateCcwIcon />Buka lagi</Button> : null}
              {canCancelSalesOrder(editingOrder) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingId)}><XCircleIcon />Batal</Button> : null}
            </div>
          ) : null}
          <p className="truncate text-xs text-muted-foreground" title="Konfirmasi memeriksa stok. Pengiriman penuh memotong stok sekali; pengiriman sebagian tidak.">Konfirmasi memeriksa stok · pengiriman penuh memotong stok sekali.</p>
        </form>
      </CreateSheet>
    </div>
  )
}
