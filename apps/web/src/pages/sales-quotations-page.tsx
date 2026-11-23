"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  AlarmClockIcon,
  CheckCircle2Icon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  InboxIcon,
  PlusIcon,
  PrinterIcon,
  RotateCcwIcon,
  SendIcon,
  ShoppingCartIcon,
  TimerOffIcon,
  Trash2Icon,
  TrophyIcon,
  XCircleIcon,
} from "lucide-react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { pageSlice } from "@/lib/table-page"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import {
  CURRENCY_OPTIONS,
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import {
  INVENTORY_STORAGE_KEY,
  INVENTORY_UPDATED_EVENT,
  loadInventoryAsync,
  loadInventoryRowsByIds,
  type InventoryItem,
} from "@/lib/inventory-store"
import { useTx } from "@/lib/i18n"
import { LEAD_STORAGE_KEY, leadStageLabel, type Lead } from "@/lib/lead-store"
import {
  acceptQuotation,
  canAcceptOrRejectQuotation,
  canEditQuotation,
  canSendQuotation,
  createQuotation,
  DEFAULT_TERMS,
  deleteQuotation,
  effectiveQuotationStatus,
  expireQuotation,
  formatQuotationMoney,
  isExpiringSoon,
  listLeadsForQuotation,
  loadQuotationStore,
  nextQuotationNumber,
  persistQuotationStore,
  QUOTATION_OWNERS,
  QUOTATION_STATUSES,
  QUOTATION_STORAGE_KEY,
  quotationLineTotal,
  quotationStatusLabel,
  quotationTotal,
  quotationTotals,
  rejectQuotation,
  reopenQuotation,
  sendQuotation,
  sortQuotationsNewestFirst,
  suggestedSellPrice,
  summarizeQuotations,
  updateQuotation,
  type QuotationStatus,
  type QuotationStore,
  type SalesQuotation,
} from "@/lib/quotation-store"
import {
  canConvertQuotationToSalesOrder,
  createSalesOrderFromQuotation,
  loadSalesOrderStore,
  markQuotationConverted,
  persistSalesOrderStore,
  SALES_ORDER_STORAGE_KEY,
  type SalesOrder,
} from "@/lib/sales-order-store"
import { downloadCsv } from "@/lib/valuation-store"
import { blankAs } from "@/lib/form-defaults"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<SalesQuotation>()
const NONE_LEAD = "__none__"

type LineFormState = {
  key: string
  id?: string
  sku?: string
  description: string
  quantity: string
  unit: string
  unitPrice: string
  discountPercent: string
}

type QuotationFormState = {
  number: string
  customerName: string
  company: string
  leadId: string
  date: string
  validUntil: string
  owner: string
  status: QuotationStatus
  currency: CurrencyCode
  discountPercent: string
  taxPercent: string
  notes: string
  terms: string
  lines: LineFormState[]
}

function todayStr(): string {
  return businessDate(new Date())
}
function plusDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return dateStr
  d.setDate(d.getDate() + days)
  return businessDate(d)
}
/** A blank line quantity saves as 1 (the value the form used to pre-fill). */
const DEFAULT_LINE_QTY = "1"
function emptyLine(): LineFormState {
  return { key: `line_${Math.random().toString(36).slice(2, 9)}`, description: "", quantity: "", unit: "pcs", unitPrice: "", discountPercent: "" }
}
function emptyForm(currency: CurrencyCode, number = ""): QuotationFormState {
  const date = todayStr()
  return {
    number, customerName: "", company: "", leadId: NONE_LEAD,
    date, validUntil: plusDays(date, 14), owner: QUOTATION_OWNERS[0],
    status: "draft", currency, discountPercent: "", taxPercent: "11",
    notes: "", terms: DEFAULT_TERMS, lines: [emptyLine()],
  }
}
function money(amount: number, currency: CurrencyCode): string {
  return formatQuotationMoney(amount, currency)
}

/** Keep select labels from stretching the sheet / dropdown (full text via title). */
function truncateLabel(text: string, max = 36): string {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}
function leadOptionLabel(lead: Lead): string {
  const company = lead.company?.trim()
  return truncateLabel(company && company !== lead.name ? `${company} — ${lead.name}` : lead.name)
}
function leadOptionTitle(lead: Lead): string {
  return `${lead.company || lead.name} — ${lead.name} (${leadStageLabel(lead.stage)})`
}
/** "2026-11-15" → "15 Nov 2026" (falls back to the raw value). */
function compactDate(dateStr: string): string {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return dateStr
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
}

function StatusBadge({ quotation }: { quotation: SalesQuotation }) {
  const status = effectiveQuotationStatus(quotation)
  const derived = status === "expired" && quotation.status !== "expired"
  const cls =
    status === "accepted" || status === "converted"
      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
      : status === "sent"
        ? "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400"
        : status === "rejected"
          ? "border-destructive/30 bg-destructive/10 text-destructive"
          : status === "expired"
            ? "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400"
            : ""
  const Icon = status === "accepted" || status === "converted" ? CheckCircle2Icon : status === "sent" ? SendIcon : status === "rejected" ? XCircleIcon : status === "expired" ? TimerOffIcon : FileTextIcon
  return (
    <Badge variant={status === "draft" ? "secondary" : "outline"} className={cn("gap-1 px-1.5", cls)}>
      <Icon className="size-3.5" />
      {quotationStatusLabel(status)}{derived ? "(otomatis)" : ""}
    </Badge>
  )
}

/** Customer-facing print document — only this root is visible when printing a quotation. */
function QuotationPrintDocument({ quotation }: { quotation: SalesQuotation }) {
  const totals = quotationTotals(quotation)
  const status = effectiveQuotationStatus(quotation)
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Penawaran Penjualan" subtitle={`${quotation.number} · ${quotationStatusLabel(status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Penawaran</p>
            <p className="text-xl font-semibold">{quotation.number}</p>
            <p className="text-xs text-muted-foreground">Tanggal: {quotation.date} · Berlaku sampai: {quotation.validUntil}</p>
          </div>
          <div className="text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Ditujukan untuk</p>
            <p className="font-semibold">{quotation.company || quotation.customerName || "—"}</p>
            {quotation.company && quotation.customerName ? <p>{quotation.customerName}</p> : null}
            {quotation.leadName ? <p className="text-xs text-muted-foreground">Re: {quotation.leadName}</p> : null}
          </div>
        </div>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 text-left text-xs tracking-wide uppercase">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-2">Deskripsi</th>
              <th className="py-2 pr-2 text-right">Qty</th>
              <th className="py-2 pr-2">Satuan</th>
              <th className="py-2 pr-2 text-right">Harga satuan</th>
              <th className="py-2 pr-2 text-right">Disk. %</th>
              <th className="py-2 text-right">Jumlah</th>
            </tr>
          </thead>
          <tbody>
            {quotation.lines.map((line, i) => (
              <tr key={line.id} className="border-b align-top">
                <td className="py-2 pr-2 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium">{line.description}</span>
                  {line.sku ? <span className="block text-xs text-muted-foreground">{line.sku}</span> : null}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{line.quantity}</td>
                <td className="py-2 pr-2">{line.unit}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{money(line.unitPrice, quotation.currency)}</td>
                <td className="py-2 pr-2 text-right tabular-nums">{line.discountPercent || 0}%</td>
                <td className="py-2 text-right tabular-nums">{money(quotationLineTotal(line), quotation.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="ms-auto flex w-72 flex-col gap-1">
          <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums">{money(totals.subtotal, quotation.currency)}</span></div>
          {totals.discountAmount > 0 ? (
            <div className="flex justify-between"><span className="text-muted-foreground">Diskon ({quotation.discountPercent}%)</span><span className="tabular-nums">−{money(totals.discountAmount, quotation.currency)}</span></div>
          ) : null}
          {totals.taxAmount > 0 ? (
            <div className="flex justify-between"><span className="text-muted-foreground">Pajak / PPN ({quotation.taxPercent}%)</span><span className="tabular-nums">{money(totals.taxAmount, quotation.currency)}</span></div>
          ) : null}
          <div className="flex justify-between border-t pt-2 text-base font-semibold"><span>Total akhir</span><span className="tabular-nums">{money(totals.total, quotation.currency)}</span></div>
          <p className="text-xs text-muted-foreground">Mata uang: {quotation.currency} · Berlaku sampai {quotation.validUntil}</p>
        </div>

        {quotation.notes ? (
          <div><p className="font-semibold">Catatan</p><p className="whitespace-pre-line">{quotation.notes}</p></div>
        ) : null}
        {quotation.terms ? (
          <div><p className="font-semibold">Syarat &amp; ketentuan</p><p className="whitespace-pre-line text-xs">{quotation.terms}</p></div>
        ) : null}
        <div className="mt-4 flex items-end justify-between gap-6 text-xs text-muted-foreground">
          <p>Disiapkan oleh {quotation.owner || "—"}</p>
          <div className="w-56 text-center"><div className="mb-10 border-b" /><p>Persetujuan pelanggan (tanda tangan / tanggal)</p></div>
        </div>
      </div>
    </div>
  )
}

export function SalesQuotationsPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const [store, setStore] = useState<QuotationStore>({ quotations: [] })
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([])
  const [convertingId, setConvertingId] = useState<string | null>(null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(() => loadCurrencySettings())
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<QuotationFormState>(() => emptyForm("USD"))
  const [inventoryPicker, setInventoryPicker] = useState("")
  const [printingQuotation, setPrintingQuotation] = useState<SalesQuotation | null>(null)

  useEffect(() => {
    setStore(loadQuotationStore())
    try { setSalesOrders(loadSalesOrderStore().orders) } catch { setSalesOrders([]) }
    setLeads(listLeadsForQuotation())
    setCurrencySettings(loadCurrencySettings())
  }, [])

  // Inventory only when create/edit sheet is open (picker already defers; array used for suggested price).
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
    const onStorage = (event: StorageEvent) => {
      if (event.key === INVENTORY_STORAGE_KEY || event.key === null) load()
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
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refreshCurrency()
      if (event.key === LEAD_STORAGE_KEY || event.key === null) setLeads(listLeadsForQuotation())
      if (event.key === QUOTATION_STORAGE_KEY || event.key === null) setStore(loadQuotationStore())
      if (event.key === SALES_ORDER_STORAGE_KEY || event.key === null) { try { setSalesOrders(loadSalesOrderStore().orders) } catch { /* keep */ } }
    }
    const onAfterPrint = () => setPrintingQuotation(null)
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    window.addEventListener("afterprint", onAfterPrint)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("afterprint", onAfterPrint)
    }
  }, [])

  const summary = useMemo(() => summarizeQuotations(store.quotations), [store.quotations])
  const sorted = useMemo(() => sortQuotationsNewestFirst(store.quotations), [store.quotations])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((item) =>
      [item.number, item.customerName, item.company, item.leadName ?? "", item.owner, quotationStatusLabel(effectiveQuotationStatus(item)), item.notes ?? ""]
        .join(" ").toLowerCase().includes(q) ||
      item.lines.some((l) => l.description.toLowerCase().includes(q) || (l.sku ?? "").toLowerCase().includes(q)),
    )
  }, [sorted, query])

  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (i) => effectiveQuotationStatus(i)), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((i) => statusFilters.length === 0 || statusFilters.includes(effectiveQuotationStatus(i))),
    [queryFiltered, statusFilters],
  )
  const pageRows = useMemo(() => pageSlice(filtered, pagination), [filtered, pagination])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const formTotals = useMemo(() => quotationTotals({
    currency: form.currency,
    discountPercent: Number(form.discountPercent) || 0,
    taxPercent: Number(form.taxPercent) || 0,
    lines: form.lines.map((l) => ({
      id: l.key, sku: l.sku, description: l.description,
      quantity: Number(blankAs(l.quantity, DEFAULT_LINE_QTY)) || 0, unit: l.unit,
      unitPrice: parseNominalInput(l.unitPrice) || 0, discountPercent: Number(l.discountPercent) || 0,
    })),
  }), [form])

  const editingQuotation = editingId ? store.quotations.find((q) => q.id === editingId) ?? null : null
  const formReadOnly = Boolean(editingQuotation && !canEditQuotation(editingQuotation))
  const selectedLead = form.leadId !== NONE_LEAD ? leads.find((l) => l.id === form.leadId) ?? null : null
  const leadHint = selectedLead
    ? `${leadStageLabel(selectedLead.stage)} · est. ${formatQuotationMoney(selectedLead.estimatedValue, form.currency)} · Close ${compactDate(selectedLead.expectedClose)}`
    : null
  const leadHintFull = selectedLead
    ? `${leadOptionTitle(selectedLead)} · est. ${formatQuotationMoney(selectedLead.estimatedValue, form.currency)} · expected close ${selectedLead.expectedClose} — selecting a lead only prefills customer, company, and owner.`
    : null

  function commitStore(next: QuotationStore) {
    setStore(next)
    persistQuotationStore(next)
  }
  function resetForm() {
    setForm(emptyForm(currencySettings.code, nextQuotationNumber(store.quotations)))
    setEditingId(null)
    setInventoryPicker("")
  }
  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }
  function refreshSources() {
    setLeads(listLeadsForQuotation())
  }
  function openCreate() {
    setEditingId(null)
    refreshSources()
    setForm(emptyForm(currencySettings.code, nextQuotationNumber(store.quotations)))
    setSheetOpen(true)
  }
  function openEdit(q: SalesQuotation) {
    refreshSources()
    setEditingId(q.id)
    setForm({
      number: q.number, customerName: q.customerName, company: q.company,
      leadId: q.leadId ?? NONE_LEAD, date: q.date, validUntil: q.validUntil,
      owner: q.owner, status: q.status, currency: q.currency,
      discountPercent: String(q.discountPercent), taxPercent: String(q.taxPercent),
      notes: q.notes ?? "", terms: q.terms ?? "",
      lines: q.lines.length > 0 ? q.lines.map((l) => ({
        key: l.id, id: l.id, sku: l.sku, description: l.description,
        quantity: String(l.quantity), unit: l.unit,
        unitPrice: formatNominalDisplay(l.unitPrice), discountPercent: String(l.discountPercent),
      })) : [emptyLine()],
    })
    setSheetOpen(true)
  }

  function onLeadChange(leadId: string) {
    setForm((prev) => {
      if (leadId === NONE_LEAD) return { ...prev, leadId }
      const lead = leads.find((l) => l.id === leadId)
      if (!lead) return { ...prev, leadId }
      // Prefill only — accepting a quotation never mutates the linked lead.
      return {
        ...prev, leadId,
        company: lead.company || prev.company,
        customerName: lead.contactPerson || prev.customerName,
        owner: lead.owner || prev.owner,
      }
    })
  }

  function addInventoryItem(itemId: string) {
    const item =
      inventoryItems.find((i) => i.id === itemId) ??
      loadInventoryRowsByIds<InventoryItem>([itemId])[0]
    if (!item) return
    const price = suggestedSellPrice(item)
    setForm((prev) => {
      const newLine: LineFormState = {
        key: `line_${Math.random().toString(36).slice(2, 9)}`,
        sku: item.sku, description: item.name, quantity: "", unit: item.unit,
        unitPrice: price ? formatNominalDisplay(price) : "", discountPercent: "",
      }
      const blankOnly = prev.lines.length === 1 && !prev.lines[0].description.trim()
      return { ...prev, lines: blankOnly ? [newLine] : [...prev.lines, newLine] }
    })
    setInventoryPicker("")
    if (!price) toast.message(`${item.name} belum punya harga jual POS — isi harga satuan manual`)
  }

  function updateLine(key: string, patch: Partial<Omit<LineFormState, "key">>) {
    setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) { toast.error("Penawaran ini tidak bisa diubah — buka lagi ke draf terlebih dahulu"); return }
    const input = {
      number: form.number, date: form.date, validUntil: form.validUntil,
      customerName: form.customerName, company: form.company,
      leadId: form.leadId === NONE_LEAD ? undefined : form.leadId,
      leadName: selectedLead ? selectedLead.name : editingQuotation?.leadId === form.leadId ? editingQuotation.leadName : undefined,
      owner: form.owner, currency: form.currency,
      discountPercent: Number(form.discountPercent) || 0,
      taxPercent: Number(form.taxPercent) || 0,
      notes: form.notes, terms: form.terms,
      lines: form.lines.map((l) => ({
        id: l.id, sku: l.sku, description: l.description,
        quantity: Number(blankAs(l.quantity, DEFAULT_LINE_QTY)) || 0, unit: l.unit || "pcs",
        unitPrice: parseNominalInput(l.unitPrice) || 0, discountPercent: Number(l.discountPercent) || 0,
      })),
    }
    if (editingId) {
      const result = updateQuotation(store, editingId, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result)
      toast.success("Quotation updated")
    } else {
      const created = createQuotation(input)
      if ("error" in created) { toast.error(created.error); return }
      if (store.quotations.some((q) => q.number.trim().toLowerCase() === created.number.trim().toLowerCase())) {
        toast.error("Nomor penawaran sudah ada"); return
      }
      commitStore({ quotations: [created, ...store.quotations] })
      toast.success("Penawaran dibuat")
    }
    setSheetOpen(false)
    resetForm()
  }

  function runStatus(id: string, action: (s: QuotationStore, i: string) => QuotationStore | { error: string }, ok: string): boolean {
    const result = action(store, id)
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result)
    const next = result.quotations.find((q) => q.id === id)
    if (next && editingId === id) setForm((prev) => ({ ...prev, status: next.status }))
    toast.success(ok)
    return true
  }
  const onSend = (id: string) => runStatus(id, sendQuotation, "Quotation sent")
  const onAccept = (id: string) => runStatus(id, acceptQuotation, "Quotation accepted")
  const onReject = (id: string) => runStatus(id, rejectQuotation, "Quotation rejected")
  const onExpire = (id: string) => runStatus(id, expireQuotation, "Quotation marked expired")
  const onReopen = (id: string) => runStatus(id, reopenQuotation, "Reopened as draft")

  function onConvert(q: SalesQuotation) {
    if (convertingId) return
    // Re-read both stores so a just-created SO (or status change) is honoured.
    let freshOrders: SalesOrder[]
    let freshQuotation: SalesQuotation | undefined
    try {
      freshOrders = loadSalesOrderStore().orders
      freshQuotation = loadQuotationStore().quotations.find((item) => item.id === q.id)
    } catch { toast.error("Gagal memuat pesanan penjualan"); return }
    setSalesOrders(freshOrders)
    if (!freshQuotation) { toast.error("Penawaran tidak ditemukan"); return }
    if (!canConvertQuotationToSalesOrder(freshQuotation, freshOrders)) {
      toast.error(`${freshQuotation.number} tidak bisa dikonversi — harus berstatus Diterima dan belum punya Pesanan Penjualan`)
      return
    }
    setConvertingId(q.id)
    try {
      const created = createSalesOrderFromQuotation(freshQuotation, freshOrders)
      if ("error" in created) { toast.error(created.error); return }
      // Create + persist the SO first, then mark the quotation Converted.
      try {
        persistSalesOrderStore({ orders: [created, ...freshOrders] })
      } catch { toast.error(`Gagal menyimpan ${created.number} — penawaran tidak dikonversi`); return }
      setSalesOrders([created, ...freshOrders])
      const marked = markQuotationConverted(freshQuotation.id)
      setStore(loadQuotationStore())
      if (!marked) {
        // SO exists and references the quotation, so reconversion is blocked.
        toast.warning(`${created.number} dibuat, tetapi ${freshQuotation.number} tidak ditandai Dikonversi`)
      } else {
        toast.success(`${created.number} dibuat dari ${freshQuotation.number}`)
      }
      if (sheetOpen) onSheetOpenChange(false)
      navigate("/sales/orders")
    } finally {
      setConvertingId(null)
    }
  }

  function onDelete(id: string) {
    const result = deleteQuotation(store, id)
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result)
    toast.success("Penawaran dihapus")
  }
  function onBulkDelete(ids: string[]) {
    let next = store, removed = 0
    for (const id of ids) {
      const result = deleteQuotation(next, id)
      if ("error" in result) continue
      next = result; removed += 1
    }
    commitStore(next)
    if (removed === 0) { toast.error("Tidak ada penawaran yang bisa dihapus (penawaran yang diterima disimpan)"); return }
    toast.success(`${removed} penawaran dihapus`)
  }

  async function onPrint(q: SalesQuotation) {
    // Tutup sheet agar root cetak tidak tertutup portal UI.
    if (sheetOpen) onSheetOpenChange(false)
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrintingQuotation(q))
    toast.message("Membuka dialog cetak…", { description: `${q.number} — dokumen penawaran pelanggan.` })
    const result = await printPrintRootAfterPaint({
      title: `Penawaran ${q.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrintingQuotation(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrintingQuotation(null), 800)
    }
  }

  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(
      `sales-quotations-${stamp}.csv`,
      ["Number", "Date", "Valid Until", "Customer", "Company", "Lead", "Status", "Owner", "Currency", "Subtotal", "Discount", "Tax", "Total"],
      sorted.map((q) => {
        const t = quotationTotals(q)
        return [q.number, q.date, q.validUntil, q.customerName, q.company, q.leadName ?? "", quotationStatusLabel(effectiveQuotationStatus(q)), q.owner, q.currency, t.subtotal, t.discountAmount, t.taxAmount, t.total]
      }),
      { title: "Penawaran Penjualan" },
    )
    toast.success(`Semua ${sorted.length} penawaran diekspor`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<SalesQuotation>(),
    columnHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="No. Penawaran" />,
      cell: ({ row }) => (
        <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.number}</button>
      ),
    }),
    columnHelper.display({
      id: "customer",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pelanggan" />,
      cell: ({ row }) => (
        <div className="flex min-w-40 flex-col gap-0.5">
          <span className="font-medium">{row.original.company || row.original.customerName || "—"}</span>
          {row.original.company && row.original.customerName ? <span className="text-xs text-muted-foreground">{row.original.customerName}</span> : null}
          {row.original.leadName ? <span className="text-xs text-muted-foreground">Prospek: {row.original.leadName}</span> : null}
        </div>
      ),
    }),
    columnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Tanggal" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
    }),
    columnHelper.accessor("validUntil", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Berlaku Sampai" />,
      cell: ({ row }) => {
        const soon = isExpiringSoon(row.original)
        const eff = effectiveQuotationStatus(row.original)
        return (
          <span className={cn("tabular-nums text-muted-foreground", soon && "font-medium text-amber-700 dark:text-amber-400", eff === "expired" && "text-destructive")}>
            {formatTanggal(row.original.validUntil)}{soon ? "· segera" : eff === "expired" ? "· kedaluwarsa" : ""}
          </span>
        )
      },
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <StatusBadge quotation={row.original} />,
    }),
    columnHelper.display({
      id: "total",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Total" />,
      cell: ({ row }) => <span className="font-medium tabular-nums">{money(quotationTotal(row.original), row.original.currency)}</span>,
    }),
    columnHelper.accessor("owner", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pemilik" />,
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.owner || "—"}</span>,
    }),
    columnHelper.display({
      id: "actions",
      cell: ({ row }) => {
        const item = row.original
        const eff = effectiveQuotationStatus(item)
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                <EllipsisVerticalIcon /><span className="sr-only">Buka menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(item)}>{canEditQuotation(item) ? "Edit" : "Lihat detail"}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onPrint(item)}><PrinterIcon className="size-3.5" />Cetak penawaran</DropdownMenuItem>
              {canSendQuotation(item) ? <DropdownMenuItem onClick={() => onSend(item.id)}><SendIcon className="size-3.5" />Kirim</DropdownMenuItem> : null}
              {canAcceptOrRejectQuotation(item) ? <DropdownMenuItem onClick={() => onAccept(item.id)}><CheckCircle2Icon className="size-3.5" />Terima</DropdownMenuItem> : null}
              {canAcceptOrRejectQuotation(item) ? <DropdownMenuItem onClick={() => onReject(item.id)}><XCircleIcon className="size-3.5" />Tolak</DropdownMenuItem> : null}
              {canConvertQuotationToSalesOrder(item, salesOrders) ? <DropdownMenuItem disabled={convertingId !== null} onClick={() => onConvert(item)}><ShoppingCartIcon className="size-3.5" />Jadikan Pesanan Penjualan</DropdownMenuItem> : null}
              {(eff === "draft" || eff === "sent") && item.status !== "expired" ? <DropdownMenuItem onClick={() => onExpire(item.id)}><TimerOffIcon className="size-3.5" />Tandai kedaluwarsa</DropdownMenuItem> : null}
              {item.status === "sent" || item.status === "rejected" || item.status === "expired" ? <DropdownMenuItem onClick={() => onReopen(item.id)}><RotateCcwIcon className="size-3.5" />Buka lagi sebagai draf</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={item.status === "accepted" || item.status === "converted"} onClick={() => onDelete(item.id)}>Hapus</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store.quotations, salesOrders, convertingId]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryCards = [
    { label: "Penawaran Bulan Ini", value: String(summary.thisMonthCount), hint: `${money(summary.thisMonthValue, currencySettings.code)} quoted (per-quotation currency totals summed)`, icon: FileTextIcon },
    { label: "Nilai Menunggu (Terkirim)", value: money(summary.pendingValue, currencySettings.code), hint: `${summary.pendingCount} terkirim, menunggu keputusan`, icon: InboxIcon },
    { label: "Nilai Diterima", value: money(summary.acceptedValue, currencySettings.code), hint: `${summary.acceptedCount} diterima · ${summary.winRate.toFixed(0)}% tingkat menang dari yang sudah diputuskan`, icon: TrophyIcon },
    { label: "Segera Kedaluwarsa (≤7 hari)", value: String(summary.expiringSoonCount), hint: `${money(summary.expiringSoonValue, currencySettings.code)} draf/terkirim kedaluwarsa minggu ini`, icon: AlarmClockIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className={cn("@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0", printingQuotation && "print:hidden")}>
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Sales Quotations", "Penawaran Penjualan")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx("Quotes to customers — link a lead, price line items, send, and print a customer document, offline in localStorage.", "Penawaran ke pelanggan — tautkan prospek, beri harga per baris, kirim, dan cetak dokumen pelanggan, offline di penyimpanan lokal.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />{tx("Export CSV", "Ekspor CSV")}</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />Penawaran baru</Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @4xl/main:grid-cols-4">
            {summaryCards.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription className="flex items-center gap-1.5"><card.icon className="size-3.5" />{card.label}</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle>
                </CardHeader>
                <CardContent><p className="text-sm text-muted-foreground">{card.hint}</p></CardContent>
              </Card>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">Penawaran</h3>
              <p className="text-sm text-muted-foreground">
                Buka baris untuk melihat atau mengubah. Draf yang lewat masa berlaku — dan penawaran terkirim yang kedaluwarsa — otomatis berstatus Kedaluwarsa. Terima, lalu Jadikan Pesanan Penjualan dari menu baris.
              </p>
            </div>
            <ResourceDataTable
              data={pageRows}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari nomor, pelanggan, perusahaan, prospek, item…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="penawaran"
              onBatchDelete={onBulkDelete}
              addLabel="Penawaran baru"
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter title="Status" options={QUOTATION_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Penawaran dapat diisi otomatis dari data prospek.
          </p>
        </div>
      </ShellMainContent>

      {/* Print-only customer document: rendered only while printingQuotation is
          set (cleared on afterprint). The screen shell above is print:hidden in
          that state, and this root is hidden on screen — so only the quotation
          prints, via the global [data-print-root] print CSS. */}
      {printingQuotation ? <QuotationPrintDocument quotation={printingQuotation} /> : null}

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "Lihat penawaran" : "Ubah penawaran") : "Penawaran baru"}
        description={formReadOnly ? "Hanya lihat — buka lagi ke draf untuk mengubah." : "Header, prospek, dan item."}
        footer={formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Tutup</Button>
        ) : (
          <CreateSheetSubmit form="quotation-form"><PlusIcon />{editingId ? "Simpan perubahan" : "Buat penawaran"}</CreateSheetSubmit>
        )}
      >
        <form id="quotation-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-number">Nomor</Label>
              <Input id="qt-number" className="min-w-0" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="QT-1009" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label>Mata uang</Label>
              <Select value={form.currency} onValueChange={(v) => setForm((p) => ({ ...p, currency: v as CurrencyCode }))} disabled={formReadOnly}>
                <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Mata uang" /></SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">{CURRENCY_OPTIONS.map((o) => <SelectItem key={o.code} value={o.code}>{o.code}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label>Prospek terkait (opsional)</Label>
            <Select value={form.leadId} onValueChange={onLeadChange} disabled={formReadOnly}>
              <SelectTrigger className="w-full min-w-0" title={leadHintFull ?? undefined}><SelectValue placeholder="Tidak ada" /></SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                <SelectItem value={NONE_LEAD}>Tidak ada</SelectItem>
                {leads.map((lead) => (
                  <SelectItem key={lead.id} value={lead.id} title={leadOptionTitle(lead)}>{leadOptionLabel(lead)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {leadHint ? <p className="truncate text-xs text-muted-foreground" title={leadHintFull ?? undefined}>{leadHint}</p> : null}
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-company">Perusahaan</Label>
              <Input id="qt-company" value={form.company} onChange={(e) => setForm((p) => ({ ...p, company: e.target.value }))} placeholder="Nama perusahaan" disabled={formReadOnly} list={formReadOnly ? undefined : "qt-company-options"} />
              <datalist id="qt-company-options">{[...new Set(leads.map((l) => l.company).filter(Boolean))].map((n) => <option key={n} value={n} />)}</datalist>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-customer">Nama pelanggan</Label>
              <Input id="qt-customer" value={form.customerName} onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))} placeholder="Narahubung" disabled={formReadOnly} list={formReadOnly ? undefined : "qt-customer-options"} />
              <datalist id="qt-customer-options">{[...new Set(leads.map((l) => l.contactPerson).filter(Boolean))].map((n) => <option key={n} value={n} />)}</datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-date">Tanggal Penawaran</Label>
              <Input id="qt-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-valid">Berlaku Sampai</Label>
              <Input id="qt-valid" type="date" value={form.validUntil} onChange={(e) => setForm((p) => ({ ...p, validUntil: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="qt-owner">Pemilik</Label>
              <Input id="qt-owner" value={form.owner} onChange={(e) => setForm((p) => ({ ...p, owner: e.target.value }))} placeholder="Penanggung jawab" disabled={formReadOnly} list="qt-owner-options" />
              <datalist id="qt-owner-options">{QUOTATION_OWNERS.map((o) => <option key={o} value={o} />)}</datalist>
            </div>
            {editingId ? (
              <div className="grid gap-2">
                <Label>Status</Label>
                <div className="flex h-9 items-center">{editingQuotation ? <StatusBadge quotation={editingQuotation} /> : null}</div>
              </div>
            ) : null}
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="qt-notes">Catatan</Label>
            <Textarea id="qt-notes" className="max-h-24 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Catatan (opsional)" rows={2} disabled={formReadOnly} />
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="qt-terms">Syarat</Label>
            <Textarea id="qt-terms" className="max-h-32 min-w-0 resize-y overflow-y-auto" value={form.terms} onChange={(e) => setForm((p) => ({ ...p, terms: e.target.value }))} placeholder="Syarat pada penawaran tercetak" rows={3} disabled={formReadOnly} />
          </div>

          <div className="grid min-w-0 gap-3">
            <div className="flex items-center justify-between">
              <Label>Rincian barang</Label>
              {!formReadOnly ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setForm((p) => ({ ...p, lines: [...p.lines, emptyLine()] }))}><PlusIcon />Tambah baris</Button>
              ) : null}
            </div>

            {!formReadOnly ? (
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
                <InventoryProductPicker
                  className="min-w-0 flex-1"
                  value={inventoryPicker}
                  onValueChange={setInventoryPicker}
                  placeholder="Cari nama / SKU…"
                />
                <Button type="button" variant="outline" className="shrink-0" disabled={!inventoryPicker} onClick={() => addInventoryItem(inventoryPicker)}>Tambah barang</Button>
              </div>
            ) : null}
            <p className="text-xs break-words text-muted-foreground">Harga POS dipakai bila cocok; selain itu isi harga manual.</p>

            {form.lines.map((line, index) => (
              <div key={line.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-muted-foreground" title={line.sku || undefined}>Baris {index + 1}{line.sku ? ` · ${line.sku}` : ""}</span>
                  {!formReadOnly && form.lines.length > 1 ? (
                    <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                      <Trash2Icon className="size-3.5" /><span className="sr-only">Hapus baris</span>
                    </Button>
                  ) : null}
                </div>
                <Input value={line.description} onChange={(e) => updateLine(line.key, { description: e.target.value })} placeholder="Barang atau deskripsi" disabled={formReadOnly} />
                <div className="grid grid-cols-4 gap-2 [&>*]:min-w-0">
                  <div className="grid min-w-0 gap-1.5"><Label className="text-xs">Qty</Label><Input type="number" min={0} step="any" inputMode="decimal" value={line.quantity} onChange={(e) => updateLine(line.key, { quantity: e.target.value })} placeholder={DEFAULT_LINE_QTY} disabled={formReadOnly} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Satuan</Label><Input value={line.unit} onChange={(e) => updateLine(line.key, { unit: e.target.value })} placeholder="pcs" disabled={formReadOnly} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Harga satuan</Label><AmountInput value={line.unitPrice} onValueChange={(unitPrice) => updateLine(line.key, { unitPrice })} placeholder="0" disabled={formReadOnly} /></div>
                  <div className="grid gap-1.5"><Label className="text-xs">Disk. %</Label><Input type="number" min={0} max={100} step="any" inputMode="decimal" value={line.discountPercent} onChange={(e) => updateLine(line.key, { discountPercent: e.target.value })} placeholder="0" disabled={formReadOnly} /></div>
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Total baris: {money(quotationLineTotal({ id: line.key, sku: line.sku, description: line.description, quantity: Number(blankAs(line.quantity, DEFAULT_LINE_QTY)) || 0, unit: line.unit, unitPrice: parseNominalInput(line.unitPrice) || 0, discountPercent: Number(line.discountPercent) || 0 }), form.currency)}
                </p>
              </div>
            ))}

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="qt-discount">Diskon Global %</Label>
                <Input id="qt-discount" type="number" min={0} max={100} step="any" inputMode="decimal" value={form.discountPercent} onChange={(e) => setForm((p) => ({ ...p, discountPercent: e.target.value }))} placeholder="0" disabled={formReadOnly} />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="qt-tax">Pajak / PPN %</Label>
                <Input id="qt-tax" type="number" min={0} max={100} step="any" inputMode="decimal" value={form.taxPercent} onChange={(e) => setForm((p) => ({ ...p, taxPercent: e.target.value }))} disabled={formReadOnly} />
                <p className="text-xs text-muted-foreground">PPN 11% bawaan · 0 = tanpa pajak</p>
              </div>
            </div>

            <div className="grid min-w-0 gap-1.5 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Subtotal (setelah diskon baris)</span><span className="shrink-0 tabular-nums">{money(formTotals.subtotal, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Diskon global</span><span className="shrink-0 tabular-nums">−{money(formTotals.discountAmount, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2"><span className="min-w-0 truncate text-muted-foreground">Pajak ({form.taxPercent || 0}%)</span><span className="shrink-0 tabular-nums">{money(formTotals.taxAmount, form.currency)}</span></div>
              <div className="flex min-w-0 justify-between gap-2 border-t pt-1.5 font-medium"><span>Total akhir</span><span className="shrink-0 tabular-nums">{money(formTotals.total, form.currency)}</span></div>
            </div>
          </div>

          {editingId && editingQuotation ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => onPrint(editingQuotation)}><PrinterIcon />Cetak</Button>
              {canSendQuotation(editingQuotation) ? <Button type="button" variant="outline" size="sm" onClick={() => onSend(editingId)}><SendIcon />Kirim</Button> : null}
              {canAcceptOrRejectQuotation(editingQuotation) ? <Button type="button" variant="outline" size="sm" onClick={() => onAccept(editingId)}><CheckCircle2Icon />Terima</Button> : null}
              {canAcceptOrRejectQuotation(editingQuotation) ? <Button type="button" variant="outline" size="sm" onClick={() => onReject(editingId)}><XCircleIcon />Tolak</Button> : null}
              {(effectiveQuotationStatus(editingQuotation) === "draft" || effectiveQuotationStatus(editingQuotation) === "sent") && editingQuotation.status !== "expired" ? <Button type="button" variant="outline" size="sm" onClick={() => onExpire(editingId)}><TimerOffIcon />Tandai kedaluwarsa</Button> : null}
              {editingQuotation.status === "sent" || editingQuotation.status === "rejected" || editingQuotation.status === "expired" ? <Button type="button" variant="outline" size="sm" onClick={() => onReopen(editingId)}><RotateCcwIcon />Buka lagi sebagai draf</Button> : null}
              {canConvertQuotationToSalesOrder(editingQuotation, salesOrders) ? <Button type="button" variant="outline" size="sm" disabled={convertingId !== null} onClick={() => onConvert(editingQuotation)}><ShoppingCartIcon />Jadikan Pesanan Penjualan</Button> : null}
            </div>
          ) : null}

          <p className="text-xs break-words text-muted-foreground">
            Total = baris − diskon global + pajak. Terima, lalu Jadikan Pesanan Penjualan dari menu baris.
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
