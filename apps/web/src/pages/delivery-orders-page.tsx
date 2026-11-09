"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  PackageCheckIcon,
  PlusIcon,
  PrinterIcon,
  Trash2Icon,
  TruckIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import { createResourceColumnHelper, ResourceColumnHeader, ResourceDataTable, resourceBaseColumns } from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { pageSlice } from "@/lib/table-page"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import {
  canCancelDo,
  canDeleteDo,
  canDeliverDo,
  canEditDo,
  canShipDo,
  cancelDeliveryOrder,
  createDeliveryOrder,
  deleteDeliveryOrder,
  deliverDeliveryOrder,
  deliveredQtyBySoLine,
  DO_STATUSES,
  DO_STORAGE_KEY,
  doQtySummary,
  doStatusLabel,
  effectiveDeliveredQty,
  linesFromSalesOrder,
  listShippableSalesOrders,
  loadDoStore,
  loadSalesOrders,
  nextDoNumber,
  persistDoStore,
  shipDeliveryOrder,
  shippedQtyBySoLine,
  sortDosNewestFirst,
  summarizeDos,
  updateDeliveryOrder,
  type DeliveryOrder,
  type DoStatus,
  type DoStore,
  type SalesOrderSnapshot,
} from "@/lib/delivery-order-store"
import { SALES_ORDER_STORAGE_KEY } from "@/lib/sales-order-store"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"

const columnHelper = createResourceColumnHelper<DeliveryOrder>()
const NONE_SO = "__none__"

type LineFormState = {
  key: string
  id?: string
  soLineId: string
  itemId?: string
  sku?: string
  description: string
  unit: string
  orderedQty: string
  shipQty: string
  deliveredHint: number
  inTransitHint: number
}

type FormState = {
  number: string
  soKey: string
  soNumber: string
  customerName: string
  company: string
  date: string
  status: DoStatus
  deliveryAddress: string
  courier: string
  driver: string
  vehiclePlate: string
  trackingNo: string
  notes: string
  lines: LineFormState[]
}

function emptyForm(number = ""): FormState {
  return {
    number, soKey: NONE_SO, soNumber: "", customerName: "", company: "",
    date: businessDate(new Date()), status: "draft",
    deliveryAddress: "", courier: "", driver: "", vehiclePlate: "", trackingNo: "",
    notes: "", lines: [],
  }
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}
function truncateLabel(text: string, max = 48): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function StatusBadge({ status }: { status: DoStatus }) {
  if (status === "delivered") {
    return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><PackageCheckIcon className="size-3.5" />{doStatusLabel(status)}</Badge>
  }
  if (status === "shipped") {
    return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"><TruckIcon className="size-3.5" />Dikirim</Badge>
  }
  if (status === "cancelled") {
    return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{doStatusLabel(status)}</Badge>
  }
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{doStatusLabel(status)}</Badge>
}

/** Surat Jalan — only this root is visible when printing a delivery order. */
function DeliveryPrintDocument({ order }: { order: DeliveryOrder }) {
  const rows = order.lines.filter((l) => l.shipQty > 0)
  const shown = rows.length > 0 ? rows : order.lines
  return (
    <div data-print-root className="hidden print:block">
      <CompanyPrintHeader title="Surat Jalan / Delivery Note" subtitle={`${order.number} · ${doStatusLabel(order.status)}`} />
      <div className="flex flex-col gap-5 text-sm">
        <div className="flex items-start justify-between gap-6">
          <div>
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Surat Jalan</p>
            <p className="text-xl font-semibold">{order.number}</p>
            <p className="text-xs text-muted-foreground">
              Tanggal: {order.date}{order.soNumber ? `· Ref. SO: ${order.soNumber}` : ""}
            </p>
            {order.trackingNo ? <p className="text-xs text-muted-foreground">Tracking / Resi: {order.trackingNo}</p> : null}
          </div>
          <div className="max-w-72 text-right">
            <p className="text-xs tracking-wide text-muted-foreground uppercase">Kirim ke</p>
            <p className="font-semibold">{order.company || order.customerName || "—"}</p>
            {order.company && order.customerName ? <p>{order.customerName}</p> : null}
            {order.deliveryAddress ? <p className="whitespace-pre-line">{order.deliveryAddress}</p> : null}
          </div>
        </div>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b-2 text-left text-xs tracking-wide uppercase">
              <th className="py-2 pr-2">#</th>
              <th className="py-2 pr-2">Barang</th>
              <th className="py-2 pr-2 text-right">Qty shipped</th>
              <th className="py-2">Satuan</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((line, i) => (
              <tr key={line.id} className="border-b align-top">
                <td className="py-2 pr-2 tabular-nums">{i + 1}</td>
                <td className="py-2 pr-2">
                  <span className="font-medium">{line.description}</span>
                  {line.sku ? <span className="block text-xs text-muted-foreground">{line.sku}</span> : null}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{fmt(line.shipQty)}</td>
                <td className="py-2">{line.unit}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-2 gap-4 text-xs">
          <div><p className="text-muted-foreground">Kurir</p><p className="font-medium">{order.courier || "—"}</p></div>
          <div><p className="text-muted-foreground">Sopir / Kendaraan</p><p className="font-medium">{[order.driver, order.vehiclePlate].filter(Boolean).join(" · ") || "—"}</p></div>
        </div>

        {order.notes ? (
          <div><p className="font-semibold">Catatan</p><p className="whitespace-pre-line">{order.notes}</p></div>
        ) : null}

        <div className="mt-6 grid grid-cols-3 gap-6 text-center text-xs text-muted-foreground">
          <div><div className="mb-10 border-b" /><p>Gudang</p></div>
          <div><div className="mb-10 border-b" /><p>Sopir</p></div>
          <div><div className="mb-10 border-b" /><p>Penerima (nama / tanda tangan / tanggal)</p></div>
        </div>
      </div>
    </div>
  )
}

export function DeliveryOrdersPage() {
  const tx = useTx()
  const [store, setStore] = useState<DoStore>({ orders: [] })
  const [salesOrders, setSalesOrders] = useState<SalesOrderSnapshot[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [printingOrder, setPrintingOrder] = useState<DeliveryOrder | null>(null)

  function refreshSalesOrders() {
    setSalesOrders(loadSalesOrders())
  }

  useEffect(() => {
    setStore(loadDoStore())
    refreshSalesOrders()
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === DO_STORAGE_KEY || event.key === null) setStore(loadDoStore())
      if (event.key === SALES_ORDER_STORAGE_KEY || event.key === null) refreshSalesOrders()
    }
    const onAfterPrint = () => setPrintingOrder(null)
    window.addEventListener("storage", onStorage)
    window.addEventListener("afterprint", onAfterPrint)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("afterprint", onAfterPrint)
    }
  }, [])

  const summary = useMemo(() => summarizeDos(store.orders), [store.orders])
  const sorted = useMemo(() => sortDosNewestFirst(store.orders), [store.orders])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((o) =>
      [o.number, o.soNumber, o.customerName, o.company, o.deliveryAddress, o.courier, o.driver, o.vehiclePlate, o.trackingNo, doStatusLabel(o.status), o.notes ?? ""]
        .join(" ").toLowerCase().includes(q) ||
      o.lines.some((l) => l.description.toLowerCase().includes(q) || (l.sku ?? "").toLowerCase().includes(q)),
    )
  }, [sorted, query])

  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (o) => o.status), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((o) => statusFilters.length === 0 || statusFilters.includes(o.status)),
    [queryFiltered, statusFilters],
  )
  const pageRows = useMemo(() => pageSlice(filtered, pagination), [filtered, pagination])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const editingOrder = editingId ? store.orders.find((o) => o.id === editingId) ?? null : null
  const formReadOnly = Boolean(editingOrder && !canEditDo(editingOrder.status))

  const shippableSos = useMemo(() => listShippableSalesOrders(store.orders), [store.orders, salesOrders]) // eslint-disable-line react-hooks/exhaustive-deps
  const soSelectOptions = useMemo(() => {
    const map = new Map<string, SalesOrderSnapshot>()
    for (const so of shippableSos) map.set(so.id, so)
    if (form.soKey !== NONE_SO && !map.has(form.soKey)) {
      const linked = salesOrders.find((s) => s.id === form.soKey)
      if (linked) map.set(linked.id, linked)
    }
    return [...map.values()]
  }, [shippableSos, salesOrders, form.soKey])

  function commitStore(next: DoStore) {
    setStore(next)
    persistDoStore(next)
    refreshSalesOrders()
  }
  function resetForm() {
    setForm(emptyForm(nextDoNumber(store.orders)))
    setEditingId(null)
  }
  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }
  function openCreate() {
    setEditingId(null)
    refreshSalesOrders()
    setForm(emptyForm(nextDoNumber(store.orders)))
    setSheetOpen(true)
  }

  function lineFormFromDo(order: DeliveryOrder): LineFormState[] {
    const delivered = order.soId ? deliveredQtyBySoLine(store.orders, order.soId, order.id) : new Map<string, number>()
    const shipped = order.soId ? shippedQtyBySoLine(store.orders, order.soId, order.id) : new Map<string, number>()
    const so = order.soId ? salesOrders.find((s) => s.id === order.soId) : undefined
    return order.lines.map((l) => {
      const soLine = so?.lines.find((s) => s.id === l.soLineId)
      return {
        key: l.id, id: l.id, soLineId: l.soLineId, itemId: l.itemId, sku: l.sku,
        description: l.description, unit: l.unit,
        orderedQty: String(l.orderedQty), shipQty: String(l.shipQty),
        deliveredHint: soLine ? effectiveDeliveredQty(soLine, delivered) : 0,
        inTransitHint: shipped.get(l.soLineId) ?? 0,
      }
    })
  }

  function openEdit(order: DeliveryOrder) {
    refreshSalesOrders()
    setEditingId(order.id)
    setForm({
      number: order.number,
      soKey: order.soId || NONE_SO,
      soNumber: order.soNumber,
      customerName: order.customerName, company: order.company,
      date: order.date, status: order.status,
      deliveryAddress: order.deliveryAddress, courier: order.courier,
      driver: order.driver, vehiclePlate: order.vehiclePlate, trackingNo: order.trackingNo,
      notes: order.notes ?? "",
      lines: lineFormFromDo(order),
    })
    setSheetOpen(true)
  }

  function onSoChange(soId: string) {
    setForm((prev) => {
      if (soId === NONE_SO) return { ...prev, soKey: NONE_SO, soNumber: "", lines: [] }
      const so = loadSalesOrders().find((s) => s.id === soId)
      if (!so) return { ...prev, soKey: soId }
      const delivered = deliveredQtyBySoLine(store.orders, so.id, editingId ?? undefined)
      const shipped = shippedQtyBySoLine(store.orders, so.id, editingId ?? undefined)
      return {
        ...prev,
        soKey: soId,
        soNumber: so.number,
        company: so.company || prev.company,
        customerName: so.customerName || prev.customerName,
        deliveryAddress: so.shippingAddress || prev.deliveryAddress,
        lines: linesFromSalesOrder(so, store.orders, editingId ?? undefined).map((l) => {
          const soLine = so.lines.find((s) => s.id === l.soLineId)
          return {
            key: l.id, id: l.id, soLineId: l.soLineId, itemId: l.itemId, sku: l.sku,
            description: l.description, unit: l.unit,
            orderedQty: String(l.orderedQty), shipQty: String(l.shipQty),
            deliveredHint: soLine ? effectiveDeliveredQty(soLine, delivered) : 0,
            inTransitHint: shipped.get(l.soLineId) ?? 0,
          }
        }),
      }
    })
  }

  function updateLine(key: string, patch: Partial<Omit<LineFormState, "key">>) {
    setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function addManualLine() {
    setForm((prev) => ({
      ...prev,
      lines: [...prev.lines, {
        key: `line_${Math.random().toString(36).slice(2, 9)}`,
        soLineId: `manual_${Math.random().toString(36).slice(2, 9)}`,
        description: "", unit: "pcs", orderedQty: "1", shipQty: "1", deliveredHint: 0, inTransitHint: 0,
      }],
    }))
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) { toast.error("Surat jalan ini tidak bisa diubah"); return }
    const input = {
      number: form.number,
      soId: form.soKey === NONE_SO ? "" : form.soKey,
      soNumber: form.soKey === NONE_SO ? form.soNumber : (salesOrders.find((s) => s.id === form.soKey)?.number ?? form.soNumber),
      customerName: form.customerName, company: form.company, date: form.date,
      deliveryAddress: form.deliveryAddress, courier: form.courier, driver: form.driver,
      vehiclePlate: form.vehiclePlate, trackingNo: form.trackingNo, notes: form.notes,
      lines: form.lines.map((l) => ({
        id: l.id, soLineId: l.soLineId, itemId: l.itemId, sku: l.sku,
        description: l.description, unit: l.unit,
        orderedQty: Number(l.orderedQty) || 0, shipQty: Number(l.shipQty) || 0,
      })),
    }
    if (editingId) {
      const result = updateDeliveryOrder(store, editingId, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result)
      toast.success("Surat jalan diperbarui")
    } else {
      const created = createDeliveryOrder(store, input)
      if ("error" in created) { toast.error(created.error); return }
      commitStore({ orders: [created, ...store.orders] })
      toast.success("Surat jalan dibuat")
    }
    setSheetOpen(false)
    resetForm()
  }

  function runTransition(id: string, action: (s: DoStore, i: string) => DoStore | { error: string }, ok: string, description?: string): boolean {
    const result = action(store, id)
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result)
    const next = result.orders.find((o) => o.id === id)
    if (next && editingId === id) setForm((prev) => ({ ...prev, status: next.status }))
    toast.success(ok, description ? { description } : undefined)
    return true
  }
  const onShip = (id: string) => runTransition(id, shipDeliveryOrder, "Delivery shipped", "In transit — stock and the sales order update when delivery is confirmed.")
  const onDeliver = (id: string) => runTransition(id, deliverDeliveryOrder, "Delivery confirmed", "Sales order fulfilment updated; stock is deducted via the sales order when it is fully delivered.")
  const onCancel = (id: string) => runTransition(id, cancelDeliveryOrder, "Delivery order cancelled")

  function onDelete(id: string) {
    const result = deleteDeliveryOrder(store, id)
    if ("error" in result) { toast.error(result.error); return }
    commitStore(result)
    toast.success("Surat jalan dihapus")
  }
  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteDeliveryOrder(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) { toast.error("Tidak ada surat jalan yang bisa dihapus (hanya draf)"); return }
    toast.success(`${removed} surat jalan dihapus`)
  }

  async function onPrint(order: DeliveryOrder) {
    if (sheetOpen) onSheetOpenChange(false)
    const { flushSync } = await import("react-dom")
    const { printPrintRootAfterPaint } = await import("@/lib/browser-print")
    flushSync(() => setPrintingOrder(order))
    toast.message("Membuka dialog cetak…", { description: `${order.number} — Surat Jalan.` })
    const result = await printPrintRootAfterPaint({
      title: `Surat Jalan ${order.number}`,
      getRoot: () => document.querySelector("[data-print-root]"),
    })
    if (!result.ok) {
      toast.error(result.error)
      setPrintingOrder(null)
    } else if (result.mode !== "same-window") {
      window.setTimeout(() => setPrintingOrder(null), 800)
    }
  }

  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(
      `delivery-orders-${stamp}.csv`,
      ["Number", "Date", "SO Ref", "Customer", "Company", "Status", "Items", "Shipped / Ordered", "Delivery Address", "Courier", "Driver", "Vehicle", "Tracking No"],
      sorted.map((o) => [o.number, o.date, o.soNumber, o.customerName, o.company, doStatusLabel(o.status), o.lines.length, doQtySummary(o), o.deliveryAddress, o.courier, o.driver, o.vehiclePlate, o.trackingNo]),
      { title: "Surat Jalan" },
    )
    toast.success(`Semua ${sorted.length} surat jalan diekspor`)
  }

  const columns = useMemo(() => columnHelper.columns([
    ...resourceBaseColumns<DeliveryOrder>(),
    columnHelper.accessor("number", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="DO #" />,
      cell: ({ row }) => (
        <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>{row.original.number}</button>
      ),
    }),
    columnHelper.accessor("soNumber", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Ref. SO" />,
      cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.soNumber || "—"}</span>,
    }),
    columnHelper.display({
      id: "customer",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pelanggan" />,
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium" title={row.original.company || row.original.customerName}>{truncateLabel(row.original.company || row.original.customerName || "—", 32)}</span>
          {row.original.company && row.original.customerName ? <span className="truncate text-xs text-muted-foreground" title={row.original.customerName}>{truncateLabel(row.original.customerName, 32)}</span> : null}
        </div>
      ),
    }),
    columnHelper.accessor("date", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Tanggal" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
    }),
    columnHelper.accessor("status", {
      header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    }),
    columnHelper.display({
      id: "qty",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Dikirim / Dipesan" />,
      cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{doQtySummary(row.original)}</span>,
    }),
    columnHelper.display({
      id: "delivery",
      header: ({ column }) => <ResourceColumnHeader column={column} title="Pengiriman" />,
      cell: ({ row }) => {
        const o = row.original
        const main = o.trackingNo || o.courier || o.driver || "—"
        return (
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-muted-foreground" title={main}>{truncateLabel(main, 28)}</span>
            {o.deliveryAddress ? <span className="truncate text-xs text-muted-foreground" title={o.deliveryAddress}>{truncateLabel(o.deliveryAddress, 28)}</span> : null}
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
              <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                <EllipsisVerticalIcon /><span className="sr-only">Buka menu</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={() => openEdit(item)}>{canEditDo(item.status) ? "Edit" : "Lihat detail"}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => onPrint(item)}><PrinterIcon className="size-3.5" />Cetak Surat Jalan</DropdownMenuItem>
              {canShipDo(item.status) ? <DropdownMenuItem onClick={() => onShip(item.id)}><TruckIcon className="size-3.5" />Kirim</DropdownMenuItem> : null}
              {canDeliverDo(item.status) ? <DropdownMenuItem onClick={() => onDeliver(item.id)}><PackageCheckIcon className="size-3.5" />Konfirmasi terkirim</DropdownMenuItem> : null}
              {canCancelDo(item.status) ? <DropdownMenuItem onClick={() => onCancel(item.id)}><XCircleIcon className="size-3.5" />Batal</DropdownMenuItem> : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" disabled={!canDeleteDo(item.status)} onClick={() => onDelete(item.id)}>Hapus</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    }),
  ]), [store.orders]) // eslint-disable-line react-hooks/exhaustive-deps

  const summaryCards = [
    { label: "Pengiriman Hari Ini", value: String(summary.todayCount), hint: `${summary.thisMonthCount} pengiriman bulan ini`, icon: TruckIcon },
    { label: "Dalam Perjalanan", value: String(summary.inTransitCount), hint: "dikirim, menunggu konfirmasi diterima", icon: FileTextIcon },
    { label: "Menunggu Dikirim", value: String(summary.pendingShipmentCount), hint: "draf surat jalan untuk dikirim", icon: PlusIcon },
    { label: "Terkirim Bulan Ini", value: String(summary.deliveredThisMonthCount), hint: "dikonfirmasi diterima pelanggan", icon: PackageCheckIcon },
  ]

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className={cn("@container/main flex flex-1 flex-col gap-2 print:max-w-none print:px-0", printingOrder && "print:hidden")}>
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Delivery Orders", "Pengiriman (Surat Jalan)")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx("Shipments and Surat Jalan against confirmed sales orders — offline in localStorage.", "Pengiriman dan Surat Jalan dari pesanan penjualan terkonfirmasi — offline di penyimpanan lokal.")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={onExportCsv}><DownloadIcon />{tx("Export CSV", "Ekspor CSV")}</Button>
              <Button size="sm" onClick={openCreate}><PlusIcon />Pengiriman baru</Button>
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
              <h3 className="text-base font-semibold tracking-tight">Pengiriman</h3>
              <p className="text-sm text-muted-foreground">
                Kirim tidak mengubah stok maupun pesanan penjualan; konfirmasi diterima memposting pemenuhan ke pesanan penjualan, yang memotong stok sekali saat pesanan terkirim penuh.
              </p>
            </div>
            <ResourceDataTable
              data={pageRows}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari DO, SO, pelanggan, resi, barang…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="surat jalan"
              onBatchDelete={onBulkDelete}
              addLabel="Pengiriman baru"
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter title="Status" options={DO_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            Surat jalan memenuhi pesanan penjualan saat konfirmasi diterima.
          </p>
        </div>
      </ShellMainContent>

      {printingOrder ? <DeliveryPrintDocument order={printingOrder} /> : null}

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? "Lihat surat jalan" : "Ubah surat jalan") : "Surat jalan baru"}
        description={formReadOnly ? "Surat jalan yang sudah dikirim, terkirim, atau dibatalkan hanya bisa dilihat." : "Pilih pesanan penjualan yang dikonfirmasi, isi qty kirim, lalu simpan."}
        footer={formReadOnly ? (
          <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>Tutup</Button>
        ) : (
          <CreateSheetSubmit form="do-form"><PlusIcon />{editingId ? "Simpan perubahan" : "Buat surat jalan"}</CreateSheetSubmit>
        )}
      >
        <form id="do-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-number">Nomor</Label>
              <Input id="do-number" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="DO-1007" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-date">Tanggal kirim</Label>
              <Input id="do-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label>Pesanan Penjualan</Label>
            <Select value={form.soKey} onValueChange={onSoChange} disabled={formReadOnly || Boolean(editingId)}>
              <SelectTrigger className="w-full min-w-0"><SelectValue placeholder="Pilih SO terkonfirmasi" /></SelectTrigger>
              <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                <SelectItem value={NONE_SO}>Tanpa pesanan penjualan (manual)</SelectItem>
                {soSelectOptions.map((so) => (
                  <SelectItem key={so.id} value={so.id} title={`${so.number} · ${so.company || so.customerName}`}>
                    {truncateLabel(`${so.number} · ${so.company || so.customerName}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="line-clamp-1 text-xs text-muted-foreground" title="Hanya SO terkonfirmasi/terkirim sebagian yang masih ada sisa qty.">
              Hanya SO berstatus dikonfirmasi / terkirim sebagian dengan sisa qty yang ditampilkan.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-company">Perusahaan</Label>
              <Input id="do-company" value={form.company} onChange={(e) => setForm((p) => ({ ...p, company: e.target.value }))} placeholder="Nama perusahaan" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-customer">Nama pelanggan</Label>
              <Input id="do-customer" value={form.customerName} onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))} placeholder="Narahubung" disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="do-address">Alamat pengiriman</Label>
            <Textarea id="do-address" className="max-h-20 min-w-0 resize-y overflow-y-auto" value={form.deliveryAddress} onChange={(e) => setForm((p) => ({ ...p, deliveryAddress: e.target.value }))} placeholder="Jalan, kota" rows={2} disabled={formReadOnly} />
          </div>

          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-courier">Kurir</Label>
              <Input id="do-courier" value={form.courier} onChange={(e) => setForm((p) => ({ ...p, courier: e.target.value }))} placeholder="JNE, internal fleet…" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-tracking">No. resi</Label>
              <Input id="do-tracking" value={form.trackingNo} onChange={(e) => setForm((p) => ({ ...p, trackingNo: e.target.value }))} placeholder="Opsional" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-driver">Sopir</Label>
              <Input id="do-driver" value={form.driver} onChange={(e) => setForm((p) => ({ ...p, driver: e.target.value }))} placeholder="Opsional" disabled={formReadOnly} />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="do-vehicle">Plat Nomor</Label>
              <Input id="do-vehicle" value={form.vehiclePlate} onChange={(e) => setForm((p) => ({ ...p, vehiclePlate: e.target.value }))} placeholder="Opsional" disabled={formReadOnly} />
            </div>
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>Status</Label>
              <div className="flex h-9 items-center"><StatusBadge status={form.status} /></div>
            </div>
          ) : null}

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="do-notes">Catatan</Label>
            <Textarea id="do-notes" className="max-h-20 min-w-0 resize-y overflow-y-auto" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder="Catatan pengiriman (opsional)" rows={2} disabled={formReadOnly} />
          </div>

          <div className="grid min-w-0 gap-3">
            <div className="flex items-center justify-between">
              <Label>Rincian barang</Label>
              {!formReadOnly && form.soKey === NONE_SO ? (
                <Button type="button" variant="outline" size="sm" onClick={addManualLine}><PlusIcon />Tambah baris</Button>
              ) : null}
            </div>

            {form.lines.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                Pilih pesanan penjualan untuk memuat baris yang bisa dikirim, atau tambah baris manual.
              </p>
            ) : (
              form.lines.map((line, index) => {
                const ordered = Number(line.orderedQty) || 0
                const ship = Number(line.shipQty) || 0
                const remainingAfter = ordered - line.deliveredHint - line.inTransitHint - ship
                return (
                  <div key={line.key} className="grid min-w-0 gap-2 rounded-lg border p-3">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs font-medium text-muted-foreground" title={line.sku || undefined}>Baris {index + 1}{line.sku ? ` · ${line.sku}` : ""}</span>
                      {!formReadOnly && form.soKey === NONE_SO && form.lines.length > 1 ? (
                        <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                          <Trash2Icon className="size-3.5" /><span className="sr-only">Hapus baris</span>
                        </Button>
                      ) : null}
                    </div>
                    <Input value={line.description} onChange={(e) => updateLine(line.key, { description: e.target.value })} placeholder="Barang atau deskripsi" disabled={formReadOnly || form.soKey !== NONE_SO} />
                    <div className="grid grid-cols-3 gap-2 [&>*]:min-w-0">
                      <div className="grid min-w-0 gap-1.5">
                        <Label className="text-xs">Dipesan</Label>
                        <Input type="number" min={0} step="any" inputMode="decimal" value={line.orderedQty} onChange={(e) => updateLine(line.key, { orderedQty: e.target.value })} disabled={formReadOnly || form.soKey !== NONE_SO} />
                      </div>
                      <div className="grid min-w-0 gap-1.5">
                        <Label className="text-xs">Satuan</Label>
                        <Input value={line.unit} onChange={(e) => updateLine(line.key, { unit: e.target.value })} disabled={formReadOnly || form.soKey !== NONE_SO} />
                      </div>
                      <div className="grid min-w-0 gap-1.5">
                        <Label className="text-xs">Ship Qty</Label>
                        <Input type="number" min={0} step="any" inputMode="decimal" value={line.shipQty} onChange={(e) => updateLine(line.key, { shipQty: e.target.value })} disabled={formReadOnly} />
                      </div>
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground tabular-nums" title={`Terkirim ${fmt(line.deliveredHint)} · dalam perjalanan ${fmt(line.inTransitHint)} · sisa setelah surat jalan ini ${fmt(Math.max(0, remainingAfter))} ${line.unit}`}>
                      Terkirim {fmt(line.deliveredHint)} · dalam perjalanan {fmt(line.inTransitHint)} · sisa setelahnya: {fmt(Math.max(0, remainingAfter))} {line.unit}
                    </p>
                    {remainingAfter < 0 ? <p className="line-clamp-1 text-xs text-destructive">Qty kirim melebihi sisa — kurangi sebelum menyimpan.</p> : null}
                  </div>
                )
              })
            )}
          </div>

          {editingId && editingOrder ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" variant="outline" size="sm" onClick={() => onPrint(editingOrder)}><PrinterIcon />Cetak Surat Jalan</Button>
              {canShipDo(editingOrder.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onShip(editingId)}><TruckIcon />Kirim</Button> : null}
              {canDeliverDo(editingOrder.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onDeliver(editingId)}><CheckCircle2Icon />Konfirmasi terkirim</Button> : null}
              {canCancelDo(editingOrder.status) ? <Button type="button" variant="outline" size="sm" onClick={() => onCancel(editingId)}><XCircleIcon />Batal</Button> : null}
            </div>
          ) : null}

          <p className="line-clamp-2 text-xs text-muted-foreground">
            Kirim = berangkat saja (stok/SO tidak berubah). Konfirmasi diterima memposting pemenuhan ke pesanan penjualan; stok terpotong sekali lewat SO saat terkirim penuh.
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
