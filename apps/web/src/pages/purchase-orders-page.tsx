"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  CircleDotIcon,
  ClipboardListIcon,
  EllipsisVerticalIcon,
  FileStackIcon,
  FileTextIcon,
  InboxIcon,
  PackageCheckIcon,
  PlusIcon,
  SendIcon,
  ShoppingCartIcon,
  Trash2Icon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  CreateSheet,
  CreateSheetSubmit,
} from "@/components/create-sheet"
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
import { ShellMainContent } from "@/components/shell-main-content"
import { pageSlice } from "@/lib/table-page"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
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
import { InventoryProductPicker } from "@/components/inventory-product-picker"
import { InventoryQuickAddDialog } from "@/components/inventory-quick-add-dialog"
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
  formatMoney,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import {
  canCancelPo,
  canClosePo,
  canEditPo,
  canMarkPartial,
  canMarkReceived,
  canSendPo,
  cancelPurchaseOrder,
  closePurchaseOrder,
  createPurchaseOrder,
  deletePurchaseOrder,
  formatPoMoney,
  listApprovedPrsForPo,
  listAwardedRfqsForPo,
  loadPoStore,
  markPurchaseOrderPartial,
  markPurchaseOrderReceived,
  nextPoNumber,
  persistPoStore,
  PO_STATUSES,
  poStatusLabel,
  poTotal,
  sendPurchaseOrder,
  sortOrdersNewestFirst,
  summarizePo,
  updatePurchaseOrder,
  type PoStatus,
  type PoStore,
  type PurchaseOrder,
} from "@/lib/po-store"
import {
  PR_STORAGE_KEY,
  type PurchaseRequisition,
} from "@/lib/pr-store"
import {
  RFQ_STORAGE_KEY,
  type RequestForQuotation,
} from "@/lib/rfq-store"
import {
  listActiveVendorNames,
  VENDOR_STORAGE_KEY,
} from "@/lib/vendor-store"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"
import {
  canQuickAddInventoryItem,
  unauthorizedQuickAddMessage,
} from "@/lib/inventory-quick-add"
import {
  loadInventoryRowsByIds,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  loadValuationStore,
  unitCostFor,
} from "@/lib/valuation-store"

const columnHelper = createResourceColumnHelper<PurchaseOrder>()

const NONE_LINK = "__none__"

type LineFormState = {
  key: string
  id?: string
  itemId?: string
  sku?: string
  description: string
  quantity: string
  unit: string
  unitPrice: string
}

type PoFormState = {
  number: string
  vendor: string
  date: string
  status: PoStatus
  currency: CurrencyCode
  prKey: string
  rfqKey: string
  notes: string
  lines: LineFormState[]
}

function emptyLine(): LineFormState {
  return {
    key: `line_${Math.random().toString(36).slice(2, 9)}`,
    itemId: undefined,
    sku: undefined,
    description: "",
    quantity: "1",
    unit: "pcs",
    unitPrice: "",
  }
}

function lineFromInventoryItem(
  item: InventoryItem,
  existing?: Partial<LineFormState>,
): LineFormState {
  const cost = unitCostFor(loadValuationStore(), item)
  return {
    key: existing?.key ?? `line_${Math.random().toString(36).slice(2, 9)}`,
    id: existing?.id,
    itemId: item.id,
    sku: item.sku,
    description: item.name,
    quantity: existing?.quantity ?? "1",
    unit: item.unit || existing?.unit || "pcs",
    unitPrice:
      existing?.unitPrice && existing.unitPrice.trim()
        ? existing.unitPrice
        : cost > 0
          ? formatNominalDisplay(cost)
          : "",
  }
}

function emptyPoForm(
  currency: CurrencyCode,
  number = "",
): PoFormState {
  return {
    number,
    vendor: "",
    date: businessDate(new Date()),
    status: "draft",
    currency,
    prKey: NONE_LINK,
    rfqKey: NONE_LINK,
    notes: "",
    lines: [emptyLine()],
  }
}

function prKeyFor(pr: PurchaseRequisition): string {
  return `${pr.id}::${pr.number}`
}

function rfqKeyFor(rfq: RequestForQuotation): string {
  return `${rfq.id}::${rfq.number}`
}

function StatusBadge({ status }: { status: PoStatus }) {
  if (status === "received") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <PackageCheckIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "sent") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"
      >
        <SendIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "partial") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
      >
        <CircleDotIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "closed") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-violet-500/25 bg-violet-500/10 px-1.5 text-violet-700 dark:text-violet-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "cancelled") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {poStatusLabel(status)}
    </Badge>
  )
}

export function PurchaseOrdersPage() {
  const tx = useTx()
  const [store, setStore] = useState<PoStore>({ orders: [] })
  const [approvedPrs, setApprovedPrs] = useState<PurchaseRequisition[]>([])
  const [awardedRfqs, setAwardedRfqs] = useState<RequestForQuotation[]>([])
  const [activeVendorNames, setActiveVendorNames] = useState<string[]>([])
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<PoFormState>(() => emptyPoForm("USD"))
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickAddQuery, setQuickAddQuery] = useState("")
  const [quickAddLineKey, setQuickAddLineKey] = useState<string | null>(null)

  useEffect(() => {
    setStore(loadPoStore())
    setApprovedPrs(listApprovedPrsForPo())
    setAwardedRfqs(listAwardedRfqsForPo())
    setActiveVendorNames(listActiveVendorNames())
    setCurrencySettings(loadCurrencySettings())
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshLinks = () => {
      setApprovedPrs(listApprovedPrsForPo())
      setAwardedRfqs(listAwardedRfqsForPo())
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) {
        refreshCurrency()
      }
      if (
        event.key === PR_STORAGE_KEY ||
        event.key === RFQ_STORAGE_KEY ||
        event.key === null
      ) {
        refreshLinks()
      }
      if (event.key === VENDOR_STORAGE_KEY || event.key === null) {
        setActiveVendorNames(listActiveVendorNames())
      }
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const summary = useMemo(() => summarizePo(store.orders), [store.orders])

  const sorted = useMemo(
    () => sortOrdersNewestFirst(store.orders),
    [store.orders],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(
      (item) =>
        item.number.toLowerCase().includes(q) ||
        item.vendor.toLowerCase().includes(q) ||
        poStatusLabel(item.status).toLowerCase().includes(q) ||
        (item.prNumber?.toLowerCase().includes(q) ?? false) ||
        (item.rfqNumber?.toLowerCase().includes(q) ?? false) ||
        (item.notes?.toLowerCase().includes(q) ?? false) ||
        item.lines.some((line) =>
          line.description.toLowerCase().includes(q),
        ),
    )
  }, [sorted, query])

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.status),
    [queryFiltered],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (statusFilters.length === 0) return true
        return statusFilters.includes(item.status)
      }),
    [queryFiltered, statusFilters],
  )

  const pageRows = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )

  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const formTotal = useMemo(() => {
    return form.lines.reduce((acc, line) => {
      const qty = Math.max(0, Number(line.quantity) || 0)
      const price = Math.max(0, parseNominalInput(line.unitPrice) || 0)
      return acc + qty * price
    }, 0)
  }, [form.lines])

  const formReadOnly = Boolean(
    editingId &&
      store.orders.find((item) => item.id === editingId) &&
      !canEditPo(
        store.orders.find((item) => item.id === editingId)!.status,
      ),
  )

  function commitStore(next: PoStore) {
    setStore(next)
    persistPoStore(next)
  }

  function resetForm() {
    setForm(
      emptyPoForm(currencySettings.code, nextPoNumber(store.orders)),
    )
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function refreshSeedSources() {
    setApprovedPrs(listApprovedPrsForPo())
    setAwardedRfqs(listAwardedRfqsForPo())
    setActiveVendorNames(listActiveVendorNames())
  }

  function openCreate() {
    setEditingId(null)
    refreshSeedSources()
    setForm(
      emptyPoForm(currencySettings.code, nextPoNumber(store.orders)),
    )
    setSheetOpen(true)
  }

  function openEdit(order: PurchaseOrder) {
    refreshSeedSources()
    setEditingId(order.id)
    setForm({
      number: order.number,
      vendor: order.vendor,
      date: order.date,
      status: order.status,
      currency: order.currency,
      prKey:
        order.prId && order.prNumber
          ? `${order.prId}::${order.prNumber}`
          : NONE_LINK,
      rfqKey:
        order.rfqId && order.rfqNumber
          ? `${order.rfqId}::${order.rfqNumber}`
          : NONE_LINK,
      notes: order.notes ?? "",
      lines:
        order.lines.length > 0
          ? order.lines.map((line) => ({
              key: line.id,
              id: line.id,
              itemId: line.itemId,
              sku: line.sku,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
              unitPrice: formatNominalDisplay(line.unitPrice),
            }))
          : [emptyLine()],
    })
    setSheetOpen(true)
  }

  function applyInventoryToLine(lineKey: string, item: InventoryItem) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === lineKey
          ? lineFromInventoryItem(item, {
              key: line.key,
              id: line.id,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            })
          : line,
      ),
    }))
  }

  function openQuickAddForLine(lineKey: string, query = "") {
    if (!canQuickAddInventoryItem()) {
      toast.error(unauthorizedQuickAddMessage())
      return
    }
    setQuickAddLineKey(lineKey)
    setQuickAddQuery(query)
    setQuickAddOpen(true)
  }

  function updateLine(
    key: string,
    patch: Partial<Omit<LineFormState, "key">>,
  ) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === key ? { ...line, ...patch } : line,
      ),
    }))
  }

  function resolvePrLink(prKey: string): {
    prId?: string
    prNumber?: string
  } {
    if (!prKey || prKey === NONE_LINK) return {}
    const [prId, prNumber] = prKey.split("::")
    if (!prId || !prNumber) return {}
    return { prId, prNumber }
  }

  function resolveRfqLink(rfqKey: string): {
    rfqId?: string
    rfqNumber?: string
  } {
    if (!rfqKey || rfqKey === NONE_LINK) return {}
    const [rfqId, rfqNumber] = rfqKey.split("::")
    if (!rfqId || !rfqNumber) return {}
    return { rfqId, rfqNumber }
  }

  function linesAreBlank(lines: LineFormState[]): boolean {
    return lines.every((line) => !line.description.trim() && !line.id)
  }

  function onLinkPrChange(value: string) {
    setForm((prev) => {
      if (value === NONE_LINK) {
        return { ...prev, prKey: NONE_LINK }
      }
      const pr = approvedPrs.find((item) => prKeyFor(item) === value)
      if (!pr) return { ...prev, prKey: value }

      const shouldPrefill =
        !editingId && linesAreBlank(prev.lines)

      return {
        ...prev,
        prKey: value,
        currency: pr.currency,
        lines: shouldPrefill
          ? pr.lines.map((line) => ({
              key: `line_${Math.random().toString(36).slice(2, 9)}`,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
              unitPrice: formatNominalDisplay(line.estimatedPrice),
            }))
          : prev.lines,
      }
    })
  }

  function onLinkRfqChange(value: string) {
    setForm((prev) => {
      if (value === NONE_LINK) {
        return { ...prev, rfqKey: NONE_LINK }
      }
      const rfq = awardedRfqs.find((item) => rfqKeyFor(item) === value)
      if (!rfq) return { ...prev, rfqKey: value }

      const shouldPrefill =
        !editingId && linesAreBlank(prev.lines)

      const awardedQuote = rfq.quotes.find(
        (quote) => quote.vendorName === rfq.awardedVendor,
      )
      const unitHint =
        awardedQuote && rfq.lines.length > 0
          ? awardedQuote.amount /
            rfq.lines.reduce((sum, line) => sum + Math.max(1, line.quantity), 0)
          : 0

      const prLink =
        rfq.prId && rfq.prNumber
          ? { prKey: `${rfq.prId}::${rfq.prNumber}` as string }
          : {}

      let pricesByDescription = new Map<string, number>()
      if (rfq.prId) {
        const pr = approvedPrs.find((item) => item.id === rfq.prId)
        if (pr) {
          pricesByDescription = new Map(
            pr.lines.map((line) => [line.description, line.estimatedPrice]),
          )
        }
      }

      return {
        ...prev,
        rfqKey: value,
        vendor: rfq.awardedVendor || prev.vendor,
        currency: rfq.currency,
        ...prLink,
        lines: shouldPrefill
          ? rfq.lines.map((line) => ({
              key: `line_${Math.random().toString(36).slice(2, 9)}`,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
              unitPrice: formatNominalDisplay(
                pricesByDescription.get(line.description) ??
                  (unitHint > 0 ? Math.round(unitHint * 100) / 100 : 0),
              ),
            }))
          : prev.lines,
      }
    })
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) {
      toast.error("PO ini tidak bisa diubah")
      return
    }

    const missingMaster = form.lines.find(
      (line) =>
        line.description.trim() &&
        (!line.itemId?.trim() || !line.sku?.trim()),
    )
    if (missingMaster) {
      toast.error(
        tx(
          "Each line must be linked to Item Master (search or add new item).",
          "Setiap baris harus terhubung ke Master Item (cari atau tambah barang baru).",
        ),
      )
      return
    }

    const lines = form.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: Number(line.quantity) || 0,
      unit: line.unit,
      unitPrice: parseNominalInput(line.unitPrice) || 0,
      itemId: line.itemId,
      sku: line.sku,
    }))
    const { prId, prNumber } = resolvePrLink(form.prKey)
    const { rfqId, rfqNumber } = resolveRfqLink(form.rfqKey)

    if (editingId) {
      const result = updatePurchaseOrder(store, editingId, {
        number: form.number,
        vendor: form.vendor,
        date: form.date,
        currency: form.currency,
        prId,
        prNumber,
        rfqId,
        rfqNumber,
        lines,
        notes: form.notes,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Pesanan pembelian diperbarui")
    } else {
      const created = createPurchaseOrder({
        number: form.number,
        vendor: form.vendor,
        date: form.date,
        status: "draft",
        currency: form.currency,
        prId,
        prNumber,
        rfqId,
        rfqNumber,
        lines,
        notes: form.notes,
      })
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      const duplicate = store.orders.some(
        (item) =>
          item.number.trim().toLowerCase() ===
          created.number.trim().toLowerCase(),
      )
      if (duplicate) {
        toast.error("Nomor PO sudah ada")
        return
      }
      commitStore({
        orders: [created, ...store.orders],
      })
      toast.success("Pesanan pembelian dibuat")
    }

    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deletePurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Pesanan pembelian dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deletePurchaseOrder(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada PO yang bisa dihapus")
      return
    }
    toast.success(`${removed} PO dihapus`)
  }

  function onSend(id: string): boolean {
    const result = sendPurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO dikirim ke pemasok")
    return true
  }

  function onMarkPartial(id: string): boolean {
    const result = markPurchaseOrderPartial(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("Ditandai diterima sebagian")
    return true
  }

  function onMarkReceived(id: string): boolean {
    const result = markPurchaseOrderReceived(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("Ditandai diterima", {
      description: "Gunakan Penerimaan Barang untuk penerimaan resmi atas PO ini.",
    })
    return true
  }

  function onClose(id: string): boolean {
    const result = closePurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO ditutup")
    return true
  }

  function onCancel(id: string): boolean {
    const result = cancelPurchaseOrder(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PO dibatalkan")
    return true
  }

  const rowActions = useLatestHandlers({ onSend, onDelete, onClose, onMarkPartial, onMarkReceived, onCancel })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<PurchaseOrder>(),
        columnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PO #" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="font-medium text-left hover:underline"
              onClick={() => openEdit(row.original)}
            >
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("vendor", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok" />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.vendor}</span>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tanggal" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "total",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Total" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatPoMoney(poTotal(row.original), row.original.currency)}
            </span>
          ),
        }),
        columnHelper.display({
          id: "links",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PR / RFQ" />
          ),
          cell: ({ row }) => {
            const { prNumber, rfqNumber } = row.original
            if (!prNumber && !rfqNumber) {
              return <span className="text-muted-foreground">—</span>
            }
            return (
              <div className="flex flex-col gap-0.5 text-xs tabular-nums">
                {prNumber ? (
                  <span className="font-medium">{prNumber}</span>
                ) : null}
                {rfqNumber ? (
                  <span className="text-muted-foreground">{rfqNumber}</span>
                ) : null}
              </div>
            )
          },
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const item = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                    size="icon"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <EllipsisVerticalIcon />
                    <span className="sr-only">Buka menu</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openEdit(item)}>
                    {canEditPo(item.status) ? "Edit" : "Lihat detail"}
                  </DropdownMenuItem>
                  {canSendPo(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onSend(item.id)}>
                      <SendIcon className="size-3.5" />
                      Kirim
                    </DropdownMenuItem>
                  ) : null}
                  {canMarkPartial(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onMarkPartial(item.id)}>
                      <CircleDotIcon className="size-3.5" />
                      Tandai sebagian
                    </DropdownMenuItem>
                  ) : null}
                  {canMarkReceived(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onMarkReceived(item.id)}>
                      <PackageCheckIcon className="size-3.5" />
                      Tandai diterima
                    </DropdownMenuItem>
                  ) : null}
                  {canClosePo(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onClose(item.id)}>
                      <CheckCircle2Icon className="size-3.5" />
                      Tutup
                    </DropdownMenuItem>
                  ) : null}
                  {canCancelPo(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onCancel(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      Batal
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={
                      item.status === "partial" ||
                      item.status === "received" ||
                      item.status === "closed"
                    }
                    onClick={() => rowActions.onDelete(item.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store.orders, rowActions],
  )

  const prSelectOptions = useMemo(() => {
    const map = new Map<string, PurchaseRequisition>()
    for (const pr of approvedPrs) {
      map.set(prKeyFor(pr), pr)
    }
    if (form.prKey !== NONE_LINK && !map.has(form.prKey)) {
      const [prId, prNumber] = form.prKey.split("::")
      if (prId && prNumber) {
        map.set(form.prKey, {
          id: prId,
          number: prNumber,
          requester: "",
          department: "",
          date: "",
          status: "approved",
          currency: form.currency,
          lines: [],
          updatedAt: "",
        })
      }
    }
    return [...map.values()]
  }, [approvedPrs, form.prKey, form.currency])

  const rfqSelectOptions = useMemo(() => {
    const map = new Map<string, RequestForQuotation>()
    for (const rfq of awardedRfqs) {
      map.set(rfqKeyFor(rfq), rfq)
    }
    if (form.rfqKey !== NONE_LINK && !map.has(form.rfqKey)) {
      const [rfqId, rfqNumber] = form.rfqKey.split("::")
      if (rfqId && rfqNumber) {
        map.set(form.rfqKey, {
          id: rfqId,
          number: rfqNumber,
          date: "",
          dueDate: "",
          status: "awarded",
          currency: form.currency,
          invitees: [],
          lines: [],
          quotes: [],
          updatedAt: "",
        })
      }
    }
    return [...map.values()]
  }, [awardedRfqs, form.rfqKey, form.currency])

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Purchase Orders", "Pesanan Pembelian")}
              </h2>
              <p className="text-sm text-muted-foreground">
                Terbitkan PO ke pemasok, pantau status penerimaan, dan tautkan ke PR atau RFQ. Gunakan Penerimaan Barang untuk penerimaan resmi.
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              PO baru
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ShoppingCartIcon className="size-3.5" />
                  PO terbuka
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.openCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  draf + terkirim + sebagian
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <InboxIcon className="size-3.5" />
                  Menunggu penerimaan
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.awaitingReceiptCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  terkirim atau diterima sebagian
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <PackageCheckIcon className="size-3.5" />
                  Diterima bulan ini
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.receivedThisMonthCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  diterima penuh bulan ini
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                Pesanan
              </h3>
              <p className="text-sm text-muted-foreground">
                Buka baris untuk melihat atau mengubah. Saat membuat, bisa diisi dari RFQ pemenang atau PR yang disetujui.
              </p>
            </div>
            <ResourceDataTable
              data={pageRows}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari PO, pemasok, PR, RFQ, item…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="PO"
              onBatchDelete={onBulkDelete}
              addLabel="PO baru"
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title="Status"
                    options={PO_STATUSES}
                    value={statusFilters}
                    onValueChange={setStatusFilters}
                    facets={statusFacets}
                  />
                  {isFiltered ? (
                    <DataTableToolbarReset
                      onReset={() => {
                        setQuery("")
                        setStatusFilters([])
                      }}
                    />
                  ) : null}
                </div>
              }
            />
          </div>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={
          editingId
            ? formReadOnly
              ? "Lihat pesanan pembelian"
              : "Ubah pesanan pembelian"
            : "Pesanan pembelian baru"
        }
        description={
          formReadOnly
            ? "Status terkirim dan setelahnya hanya bisa dilihat. Gunakan aksi untuk memperbarui status penerimaan, menutup, atau membatalkan."
            : "Header dan baris berharga. Bisa diisi dari RFQ pemenang atau PR yang disetujui."
        }
        footer={
          formReadOnly ? (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => onSheetOpenChange(false)}
            >
              Tutup
            </Button>
          ) : (
            <CreateSheetSubmit form="po-form">
              <PlusIcon />
              {editingId ? "Simpan perubahan" : "Buat PO"}
            </CreateSheetSubmit>
          )
        }
      >
        <form id="po-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="po-number">Nomor</Label>
              <Input
                id="po-number"
                value={form.number}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="PO-3007"
                disabled={formReadOnly}
              />
            </div>
            <div className="grid gap-2">
              <Label>Mata uang</Label>
              <Select
                value={form.currency}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    currency: value as CurrencyCode,
                  }))
                }
                disabled={formReadOnly}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Mata uang" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((option) => (
                    <SelectItem key={option.code} value={option.code}>
                      {option.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="po-vendor">Pemasok</Label>
              <Input
                id="po-vendor"
                value={form.vendor}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, vendor: e.target.value }))
                }
                placeholder="Nama pemasok"
                disabled={formReadOnly}
                list={formReadOnly ? undefined : "po-vendor-options"}
              />
              <datalist id="po-vendor-options">
                {activeVendorNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="po-date">Tanggal</Label>
              <Input
                id="po-date"
                type="date"
                value={form.date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, date: e.target.value }))
                }
                disabled={formReadOnly}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label className="flex items-center gap-1.5">
                <FileStackIcon className="size-3.5 text-muted-foreground" />
                RFQ pemenang
              </Label>
              <Select
                value={form.rfqKey}
                onValueChange={onLinkRfqChange}
                disabled={formReadOnly}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Tidak ada" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_LINK}>Tidak ada</SelectItem>
                  {rfqSelectOptions.map((rfq) => (
                    <SelectItem key={rfqKeyFor(rfq)} value={rfqKeyFor(rfq)}>
                      {rfq.number}
                      {rfq.awardedVendor ? ` · ${rfq.awardedVendor}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label className="flex items-center gap-1.5">
                <ClipboardListIcon className="size-3.5 text-muted-foreground" />
                PR terkait
              </Label>
              <Select
                value={form.prKey}
                onValueChange={onLinkPrChange}
                disabled={formReadOnly}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Tidak ada" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE_LINK}>Tidak ada</SelectItem>
                  {prSelectOptions.map((pr) => (
                    <SelectItem key={prKeyFor(pr)} value={prKeyFor(pr)}>
                      {pr.number}
                      {pr.department ? ` · ${pr.department}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>Status</Label>
              <div className="flex h-9 items-center">
                <StatusBadge status={form.status} />
              </div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="po-notes">Catatan</Label>
            <Textarea
              id="po-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Catatan pengiriman atau pemasok (opsional)"
              rows={2}
              disabled={formReadOnly}
            />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between">
              <Label>Rincian barang</Label>
              {!formReadOnly ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      lines: [...prev.lines, emptyLine()],
                    }))
                  }
                >
                  <PlusIcon />
                  Tambah baris
                </Button>
              ) : null}
            </div>

            {form.lines.map((line, index) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="min-w-0 truncate text-xs font-medium text-muted-foreground"
                    title={line.sku || undefined}
                  >
                    Baris {index + 1}
                    {line.sku ? ` · ${line.sku}` : ""}
                  </span>
                  {!formReadOnly && form.lines.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          lines: prev.lines.filter(
                            (item) => item.key !== line.key,
                          ),
                        }))
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                      <span className="sr-only">Hapus baris</span>
                    </Button>
                  ) : null}
                </div>
                {!formReadOnly ? (
                  <div className="grid gap-2">
                    <InventoryProductPicker
                      value={line.itemId ?? ""}
                      onValueChange={(itemId) => {
                        if (!itemId) {
                          updateLine(line.key, {
                            itemId: undefined,
                            sku: undefined,
                          })
                          return
                        }
                        const item = loadInventoryRowsByIds<InventoryItem>([
                          itemId,
                        ])[0]
                        if (!item) {
                          toast.error(
                            tx("Item not found", "Item tidak ditemukan"),
                          )
                          return
                        }
                        applyInventoryToLine(line.key, item)
                      }}
                      placeholder={tx(
                        "Search name / SKU…",
                        "Cari nama / SKU…",
                      )}
                      emptyText={tx("No results", "Tidak ada hasil")}
                      emptyAction={{
                        label: tx("Add new item", "Tambah barang baru"),
                        onSelect: (query) =>
                          openQuickAddForLine(line.key, query),
                      }}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          openQuickAddForLine(
                            line.key,
                            line.description || line.sku || "",
                          )
                        }
                      >
                        <PlusIcon />
                        {tx("Add new item", "Tambah barang baru")}
                      </Button>
                      {!line.itemId ? (
                        <p className="self-center text-xs text-amber-700 dark:text-amber-400">
                          {tx(
                            "Link to Item Master required",
                            "Wajib tautkan ke Master Item",
                          )}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <div className="grid gap-2">
                  <Label className="sr-only">
                    {tx("Description", "Deskripsi")}
                  </Label>
                  <Input
                    value={line.description}
                    onChange={(e) =>
                      updateLine(line.key, { description: e.target.value })
                    }
                    placeholder={tx(
                      "Item name / description",
                      "Nama barang / deskripsi",
                    )}
                    disabled={formReadOnly}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Qty</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(e) =>
                        updateLine(line.key, { quantity: e.target.value })
                      }
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Satuan</Label>
                    <Input
                      value={line.unit}
                      onChange={(e) =>
                        updateLine(line.key, { unit: e.target.value })
                      }
                      placeholder="pcs"
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Harga satuan</Label>
                    <AmountInput
                      value={line.unitPrice}
                      onValueChange={(unitPrice) =>
                        updateLine(line.key, { unitPrice })
                      }
                      placeholder="0"
                      disabled={formReadOnly}
                    />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Total baris:{" "}
                  {formatMoney(
                    Math.max(0, Number(line.quantity) || 0) *
                      Math.max(0, parseNominalInput(line.unitPrice) || 0),
                    {
                      code: form.currency,
                      locale:
                        CURRENCY_OPTIONS.find(
                          (option) => option.code === form.currency,
                        )?.defaultLocale ?? "en-US",
                    },
                  )}
                </p>
              </div>
            ))}

            <div
              className={cn(
                "flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2 text-sm",
              )}
            >
              <span className="text-muted-foreground">Total pesanan</span>
              <span className="font-medium tabular-nums">
                {formatPoMoney(formTotal, form.currency)}
              </span>
            </div>
          </div>

          {editingId ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSendPo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onSend(editingId)) {
                      setForm((prev) => ({ ...prev, status: "sent" }))
                    }
                  }}
                >
                  <SendIcon />
                  Kirim
                </Button>
              ) : null}
              {canMarkPartial(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onMarkPartial(editingId)) {
                      setForm((prev) => ({ ...prev, status: "partial" }))
                    }
                  }}
                >
                  <CircleDotIcon />
                  Tandai sebagian
                </Button>
              ) : null}
              {canMarkReceived(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onMarkReceived(editingId)) {
                      setForm((prev) => ({ ...prev, status: "received" }))
                    }
                  }}
                >
                  <PackageCheckIcon />
                  Tandai diterima
                </Button>
              ) : null}
              {canClosePo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onClose(editingId)) {
                      setForm((prev) => ({ ...prev, status: "closed" }))
                    }
                  }}
                >
                  <CheckCircle2Icon />
                  Tutup
                </Button>
              ) : null}
              {canCancelPo(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onCancel(editingId)) {
                      setForm((prev) => ({ ...prev, status: "cancelled" }))
                    }
                  }}
                >
                  <XCircleIcon />
                  Batal
                </Button>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">
            Pembaruan status di sini bersifat ringan. Gunakan Penerimaan Barang untuk penerimaan resmi atas PO ini.
          </p>
        </form>
      </CreateSheet>

      <InventoryQuickAddDialog
        open={quickAddOpen}
        onOpenChange={(open) => {
          setQuickAddOpen(open)
          if (!open) setQuickAddLineKey(null)
        }}
        query={quickAddQuery}
        queryMode="auto"
        onCreated={(item) => {
          if (quickAddLineKey) {
            applyInventoryToLine(quickAddLineKey, item)
          } else {
            setForm((prev) => ({
              ...prev,
              lines: [...prev.lines, lineFromInventoryItem(item)],
            }))
          }
          setQuickAddLineKey(null)
        }}
        onUseExisting={(item) => {
          if (quickAddLineKey) applyInventoryToLine(quickAddLineKey, item)
          setQuickAddLineKey(null)
        }}
      />
    </div>
  )
}
