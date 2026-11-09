"use client"

import { formatTanggal } from "@/lib/format-date"
import { movementQtySign } from "@/lib/stock-adjustment"
import { StockLocationSelect } from "@/components/stock-location-select"
import { currentActorName, defaultTransferLocations } from "@/lib/stock-locations"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { useTx } from "@/lib/i18n"
import {
  ArrowLeftRightIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  EllipsisVerticalIcon,
  FileTextIcon,
  HistoryIcon,
  InboxIcon,
  PackageCheckIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
  TruckIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { LoadMoreFromMaster, useMasterHistoryPages } from "@/components/load-more-from-master"
import { STOCK_MOVEMENTS_HYDRATE_LIMIT } from "@/lib/business-collections"
import { mergeById } from "@/lib/master-history"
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
import { useCoalescedStore, useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import {
  canCancelTransfer, canDeleteTransfer, canEditTransfer, canReceiveTransfer, canSendTransfer,
  cancelTransfer, createTransfer, deleteTransfer, locationLabel,
  MOVEMENT_STORAGE_KEY, MOVEMENT_TYPES, movementTypeLabel,
  loadMovementStore, nextTransferNumber, persistMovementStore, receiveTransfer, sendTransfer,
  sortMovementsNewestFirst, sortTransfersNewestFirst, normalizeMovement,
  summarizeMovements, TRANSFER_STATUSES, transferQtySummary, transferStatusLabel, updateTransfer,
  type MovementStore, type MovementType, type StockMovement, type StockTransfer, type TransferStatus,
} from "@/lib/movement-store"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const transferColumnHelper = createResourceColumnHelper<StockTransfer>()
const movementColumnHelper = createResourceColumnHelper<StockMovement>()

type LineFormState = { key: string; id?: string; itemId: string; quantity: string }
type FormState = {
  number: string; date: string; fromLocationId: string; toLocationId: string
  createdBy: string; notes: string; status: TransferStatus; lines: LineFormState[]
}

let lineKeySeq = 0
function newLineKey() { lineKeySeq += 1; return `line_${lineKeySeq}_${Date.now().toString(36)}` }

function emptyForm(number = ""): FormState {
  return {
    number,
    date: businessDate(new Date()),
    fromLocationId: defaultTransferLocations().from, toLocationId: defaultTransferLocations().to,
    createdBy: currentActorName(), notes: "", status: "draft",
    lines: [{ key: newLineKey(), itemId: "", quantity: "1" }],
  }
}

function transferStatusTx(
  status: TransferStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "in_transit") return tx("In transit", "Dalam perjalanan")
  if (status === "completed") return tx("Completed", "Selesai")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  return tx("Draft", "Draft")
}

function movementTypeTx(
  type: MovementType,
  tx: (en: string, id: string) => string,
): string {
  if (type === "transfer_out") return tx("Transfer out", "Transfer keluar")
  if (type === "transfer_in") return tx("Transfer in", "Transfer masuk")
  if (type === "adjustment") return tx("Adjustment", "Penyesuaian")
  if (type === "sales_out") return tx("Sales out", "Penjualan keluar")
  if (type === "sales_return_in") return tx("Sales return in", "Retur/void penjualan masuk")
  if (type === "production_out") return tx("Production out", "Produksi keluar")
  if (type === "production_in") return tx("Production in", "Produksi masuk")
  if (type === "purchase_in") return tx("Purchase in (GRN)", "Pembelian masuk (GRN)")
  if (type === "opening_balance") return tx("Opening balance", "Saldo awal")
  if (type === "stock_reconcile") return tx("Stock card reconciliation", "Rekonsiliasi kartu stok")
  return tx("Purchase out (GRN reverse)", "Pembelian keluar (balik GRN)")
}

function StatusBadge({ status }: { status: TransferStatus }) {
  const tx = useTx()
  const label = transferStatusTx(status, tx)
  if (status === "completed") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><PackageCheckIcon className="size-3.5" />{label}</Badge>
  if (status === "in_transit") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><TruckIcon className="size-3.5" />{label}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{label}</Badge>
}

function MovementBadge({ type }: { type: StockMovement["type"] }) {
  const tx = useTx()
  const label = movementTypeTx(type, tx)
  if (type === "adjustment")
    return <Badge variant="outline" className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400">{label}</Badge>
  return type === "transfer_in" || type === "production_in" || type === "sales_return_in" || type === "opening_balance"
    ? <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400">{label}</Badge>
    : <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400">{label}</Badge>
}

/** Baris server stock_movements → StockMovement (transfer diabaikan di tab riwayat). */
function normalizeOlderMovement(row: Record<string, unknown>): StockMovement | null {
  if (row._kind !== "movement" || typeof row.id !== "string") return null
  return normalizeMovement(row as Partial<StockMovement> & { id: string })
}

export function StockMovementsPage() {
  const tx = useTx()
  const coalescedStore = useCoalescedStore(
    "stock-movements",
    loadMovementStore,
    { storageKeys: [MOVEMENT_STORAGE_KEY] },
  )
  const [store, setStore] = useState<MovementStore>(coalescedStore)
  const { items, ready: inventoryReady } = useDeferredInventorySnapshot()
  const [activeTab, setActiveTab] = useState("transfers")
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [movementQuery, setMovementQuery] = useState("")
  const [typeFilters, setTypeFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm())
  const [transferPagination, setTransferPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })
  const [movementPagination, setMovementPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })

  useEffect(() => {
    setStore(coalescedStore)
  }, [coalescedStore])

  const itemById = useMemo(() => {
    if (!inventoryReady) return new Map<string, (typeof items)[number]>()
    return new Map(items.map((i) => [i.id, i]))
  }, [items, inventoryReady])
  const summary = useMemo(() => summarizeMovements(store), [store])

  const sortedTransfers = useMemo(() => sortTransfersNewestFirst(store.transfers), [store.transfers])
  const queryFilteredTransfers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sortedTransfers
    return sortedTransfers.filter((t) =>
      t.number.toLowerCase().includes(q) ||
      locationLabel(t.fromLocationId).toLowerCase().includes(q) ||
      locationLabel(t.toLocationId).toLowerCase().includes(q) ||
      transferStatusLabel(t.status).toLowerCase().includes(q) ||
      t.createdBy.toLowerCase().includes(q) ||
      (t.notes?.toLowerCase().includes(q) ?? false) ||
      t.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)))
  }, [sortedTransfers, query])
  const statusFacets = useMemo(() => computeFacetCounts(queryFilteredTransfers, (t) => t.status), [queryFilteredTransfers])
  const filteredTransfers = useMemo(
    () => queryFilteredTransfers.filter((t) => statusFilters.length === 0 || statusFilters.includes(t.status)),
    [queryFilteredTransfers, statusFilters])
  const isTransferFiltered = query.trim().length > 0 || statusFilters.length > 0

  // Mutasi lama (di luar cache) dimuat per halaman dari master — Wave 3: kind=movement.
  const olderMovements = useMasterHistoryPages<StockMovement>({
    collection: "stock_movements",
    startOffset: STOCK_MOVEMENTS_HYDRATE_LIMIT,
    normalize: normalizeOlderMovement,
    query: { kind: "movement" },
  })
  const sortedMovements = useMemo(
    () => sortMovementsNewestFirst(mergeById(store.movements, olderMovements.rows)),
    [store.movements, olderMovements.rows],
  )
  const queryFilteredMovements = useMemo(() => {
    const q = movementQuery.trim().toLowerCase()
    if (!q) return sortedMovements
    return sortedMovements.filter((m) =>
      m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q) ||
      m.refNumber.toLowerCase().includes(q) || m.date.includes(q) ||
      movementTypeLabel(m.type).toLowerCase().includes(q) ||
      locationLabel(m.fromLocationId).toLowerCase().includes(q) ||
      locationLabel(m.toLocationId).toLowerCase().includes(q))
  }, [sortedMovements, movementQuery])
  const typeFacets = useMemo(() => computeFacetCounts(queryFilteredMovements, (m) => m.type), [queryFilteredMovements])
  const filteredMovements = useMemo(
    () => queryFilteredMovements.filter((m) => typeFilters.length === 0 || typeFilters.includes(m.type)),
    [queryFilteredMovements, typeFilters])
  const isMovementFiltered = movementQuery.trim().length > 0 || typeFilters.length > 0

  const transferPageRows = useMemo(
    () => pageSlice(filteredTransfers, transferPagination),
    [filteredTransfers, transferPagination],
  )
  const movementPageRows = useMemo(
    () => pageSlice(filteredMovements, movementPagination),
    [filteredMovements, movementPagination],
  )

  const editingTransfer = editingId ? store.transfers.find((t) => t.id === editingId) : undefined
  const formReadOnly = Boolean(editingId && editingTransfer && !canEditTransfer(editingTransfer.status))

  function commitStore(next: MovementStore) {
    setStore(next)
    persistMovementStore(next)
  }

  function resetForm() {
    setForm(emptyForm(nextTransferNumber(store.transfers)))
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setForm(emptyForm(nextTransferNumber(store.transfers)))
    setSheetOpen(true)
  }

  function openEdit(t: StockTransfer) {
    setEditingId(t.id)
    setForm({
      number: t.number, date: t.date, fromLocationId: t.fromLocationId, toLocationId: t.toLocationId,
      createdBy: t.createdBy, notes: t.notes ?? "", status: t.status,
      lines: t.lines.map((l) => ({ key: l.id, id: l.id, itemId: l.itemId, quantity: String(l.quantity) })),
    })
    setSheetOpen(true)
  }

  function updateLine(key: string, patch: Partial<Omit<LineFormState, "key">>) {
    setForm((prev) => ({ ...prev, lines: prev.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) { toast.error(tx("This transfer cannot be edited", "Transfer ini tidak bisa diedit")); return }
    const lines = form.lines.map((l) => {
      const item = itemById.get(l.itemId)
      return { id: l.id, itemId: l.itemId, sku: item?.sku ?? "", name: item?.name ?? "", unit: item?.unit ?? "pcs", quantity: Number(l.quantity) || 0 }
    })
    const input = { number: form.number, date: form.date, fromLocationId: form.fromLocationId, toLocationId: form.toLocationId, createdBy: form.createdBy, notes: form.notes, lines }
    if (editingId) {
      const result = updateTransfer(store, editingId, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result)
      toast.success(tx("Transfer updated", "Transfer diperbarui"))
    } else {
      const result = createTransfer(store, input)
      if ("error" in result) { toast.error(result.error); return }
      commitStore(result)
      toast.success(tx("Transfer created as draft", "Transfer dibuat sebagai draft"))
    }
    setSheetOpen(false)
    resetForm()
  }

  function applyResult(result: MovementStore | { error: string }, success: string): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result)
    toast.success(success)
    return true
  }

  function onDelete(id: string) {
    if (applyResult(deleteTransfer(store, id), tx("Transfer removed", "Transfer dihapus")) && editingId === id) onSheetOpenChange(false)
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteTransfer(next, id)
      if ("error" in result) continue
      next = result; removed += 1
    }
    if (removed === 0) { toast.error(tx("No transfers could be deleted", "Tidak ada transfer yang bisa dihapus")); return }
    commitStore(next)
    toast.success(
      tx(
        `${removed} transfer dihapus`,
        `${removed} transfer dihapus`,
      ),
    )
  }

  const rowActions = useLatestHandlers({ onDelete })
  const transferColumns = useMemo(
    () =>
      transferColumnHelper.columns([
        ...resourceBaseColumns<StockTransfer>(),
        transferColumnHelper.accessor("number", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Transfer #", "No. transfer")} />,
          cell: ({ row }) => (
            <button type="button" className="text-left font-medium hover:underline" onClick={() => openEdit(row.original)}>
              {row.original.number}
            </button>
          ),
        }),
        transferColumnHelper.accessor("date", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
        }),
        transferColumnHelper.display({
          id: "route",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("From → To", "Dari → Ke")} />,
          cell: ({ row }) => (
            <span className="flex items-center gap-1.5 font-medium">
              {locationLabel(row.original.fromLocationId)}
              <ArrowRightIcon className="size-3.5 text-muted-foreground" />
              {locationLabel(row.original.toLocationId)}
            </span>
          ),
        }),
        transferColumnHelper.display({
          id: "items",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Items", "Item")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{transferQtySummary(row.original)}</span>,
        }),
        transferColumnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />,
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        transferColumnHelper.accessor("createdBy", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Created by", "Dibuat oleh")} />,
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.createdBy}</span>,
        }),
        transferColumnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const t = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                    <EllipsisVerticalIcon /><span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openEdit(t)}>{canEditTransfer(t.status) ? tx("Edit", "Edit") : tx("View details", "Lihat detail")}</DropdownMenuItem>
                  {canSendTransfer(t.status) ? <DropdownMenuItem onClick={() => applyResult(sendTransfer(store, t.id), tx("Transfer sent — now in transit", "Transfer dikirim — dalam perjalanan"))}><SendIcon className="size-3.5" />{tx("Send transfer", "Kirim transfer")}</DropdownMenuItem> : null}
                  {canReceiveTransfer(t.status) ? <DropdownMenuItem onClick={() => applyResult(receiveTransfer(store, t.id), tx("Transfer received — completed", "Transfer diterima — selesai"))}><CheckCircle2Icon className="size-3.5" />{tx("Receive / complete", "Terima / selesaikan")}</DropdownMenuItem> : null}
                  {canCancelTransfer(t.status) ? <DropdownMenuItem onClick={() => applyResult(cancelTransfer(store, t.id), tx("Transfer cancelled", "Transfer dibatalkan"))}><XCircleIcon className="size-3.5" />{tx("Cancel", "Batalkan")}</DropdownMenuItem> : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canDeleteTransfer(t.status)} onClick={() => rowActions.onDelete(t.id)}>{tx("Delete", "Hapus")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store, tx, rowActions],
  )

  const movementColumns = useMemo(
    () =>
      movementColumnHelper.columns([
        movementColumnHelper.accessor("date", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
        }),
        movementColumnHelper.accessor("name", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Item", "Item")} />,
          cell: ({ row }) => (
            <div className="grid">
              <span className="font-medium">{row.original.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{row.original.sku}</span>
            </div>
          ),
        }),
        movementColumnHelper.accessor("type", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Type", "Jenis")} />,
          cell: ({ row }) => <MovementBadge type={row.original.type} />,
        }),
        movementColumnHelper.display({
          id: "route",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("From → To", "Dari → Ke")} />,
          cell: ({ row }) =>
            row.original.type === "adjustment" ? (
              <span className="text-muted-foreground">{locationLabel(row.original.locationId)}</span>
            ) : (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                {locationLabel(row.original.fromLocationId)}<ArrowRightIcon className="size-3.5" />{locationLabel(row.original.toLocationId)}
              </span>
            ),
        }),
        movementColumnHelper.accessor("quantity", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Qty", "Jml")} />,
          cell: ({ row }) => {
            const m = row.original
            const sign = movementQtySign(m.type, m.quantity)
            return (
              <span className="tabular-nums text-muted-foreground">
                {sign}{Math.abs(m.quantity)} {m.unit}
              </span>
            )
          },
        }),
        movementColumnHelper.accessor("refNumber", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Ref", "Ref")} />,
          cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.refNumber}</span>,
        }),
      ]),
    [tx],
  )

  const summaryCards = useMemo(
    () => [
      { label: tx("Transfers this month", "Transfer bulan ini"), value: summary.transfersThisMonth, hint: tx("documents created this month", "dokumen dibuat bulan ini"), icon: ArrowLeftRightIcon },
      { label: tx("In transit", "Dalam perjalanan"), value: summary.inTransitCount, hint: tx("sent, awaiting receive", "terkirim, menunggu penerimaan"), icon: TruckIcon },
      { label: tx("Drafts", "Draft"), value: summary.draftCount, hint: tx("not yet sent", "belum dikirim"), icon: FileTextIcon },
      { label: tx("Total units moved", "Total unit dipindahkan"), value: summary.totalUnitsMoved, hint: tx("across completed transfers", "dari transfer selesai"), icon: PackageCheckIcon },
    ],
    [summary, tx],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Movement & Transfers", "Pergerakan & Transfer Stok")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx("Move stock between Warehouse, Main Outlet, and Downtown, and track every movement in the ledger — offline in localStorage.", "Pindahkan stok antar lokasi dan catat setiap pergerakan di buku stok — offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}><PlusIcon />{tx("New transfer", "Transfer Baru")}</Button>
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

          <p className="text-xs text-muted-foreground">
            {tx(
              "Note: Item Master tracks one global quantity per item, so transfers record location movements in the ledger without changing total stock — POS availability is unaffected.",
              "Catatan: Item Master melacak satu kuantitas global per item, jadi transfer mencatat perpindahan lokasi di buku stok tanpa mengubah total stok — ketersediaan POS tidak terpengaruh.",
            )}
          </p>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0">
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="transfers">
                {tx("Transfers", "Transfer")}
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredTransfers.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="movements">
                {tx("Movement History", "Riwayat pergerakan")}
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{filteredMovements.length}</Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="transfers" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">{tx("Transfers", "Transfer")}</h3>
                  <p className="text-sm text-muted-foreground">{tx("Draft → send (in transit) → receive at the destination to complete.", "Draft → kirim (dalam perjalanan) → terima di tujuan untuk menyelesaikan.")}</p>
                </div>
                <ResourceDataTable
                  data={transferPageRows}
                  columns={transferColumns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder={tx("Search TRF, location, item, SKU…", "Cari TRF, lokasi, item, SKU…")}
                  batchEntityName="transfer"
                  onBatchDelete={onBulkDelete}
                  addLabel={tx("New transfer", "Transfer baru")}
                  onAddClick={openCreate}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredTransfers.length}
                  pagination={transferPagination}
                  onPaginationChange={setTransferPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title={tx("Status", "Status")} options={TRANSFER_STATUSES} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                      {isTransferFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="movements" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">{tx("Movement History", "Riwayat pergerakan")}</h3>
                  <p className="text-sm text-muted-foreground">{tx("Read-only ledger — entries are generated when a transfer is sent or received, or a stock taking session is completed.", "Buku stok hanya baca — entri dibuat saat transfer dikirim atau diterima, atau sesi stok opname selesai.")}</p>
                </div>
                <ResourceDataTable
                  data={movementPageRows}
                  columns={movementColumns}
                  searchValue={movementQuery}
                  onSearchChange={setMovementQuery}
                  searchPlaceholder={tx("Search item, SKU, ref, date…", "Cari item, SKU, ref, tanggal…")}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  getRowId={(row) => row.id}
                  manualPagination
                  rowCount={filteredMovements.length}
                  pagination={movementPagination}
                  onPaginationChange={setMovementPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter title={tx("Type", "Jenis")} options={MOVEMENT_TYPES} value={typeFilters} onValueChange={setTypeFilters} facets={typeFacets} />
                      {isMovementFiltered ? <DataTableToolbarReset onReset={() => { setMovementQuery(""); setTypeFilters([]) }} /> : null}
                    </div>
                  }
                />
                <LoadMoreFromMaster
                  shown={sortedMovements.length}
                  total={olderMovements.total}
                  loading={olderMovements.loading}
                  error={olderMovements.error}
                  onLoadMore={() => void olderMovements.loadMore()}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? (formReadOnly ? tx("View transfer", "Lihat transfer") : tx("Edit transfer", "Edit transfer")) : tx("New transfer", "Transfer baru")}
        description={formReadOnly ? tx("Sent, completed, and cancelled transfers are view-only.", "Transfer terkirim, selesai, dan dibatalkan hanya bisa dilihat.") : tx("Pick source and destination, add inventory items, then save as draft and send when ready.", "Pilih asal dan tujuan, tambahkan item persediaan, lalu simpan sebagai draft dan kirim jika siap.")}
        footer={
          formReadOnly ? (
            <Button type="button" variant="outline" className="w-full" onClick={() => onSheetOpenChange(false)}>{tx("Close", "Tutup")}</Button>
          ) : (
            <CreateSheetSubmit form="transfer-form"><PlusIcon />{editingId ? tx("Save changes", "Simpan perubahan") : tx("Create transfer", "Buat transfer")}</CreateSheetSubmit>
          )
        }
      >
        <form id="transfer-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="trf-number">{tx("Number", "Nomor")}</Label>
              <Input id="trf-number" value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} placeholder="TRF-1007" disabled={formReadOnly} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="trf-date">{tx("Date", "Tanggal")}</Label>
              <Input id="trf-date" type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} disabled={formReadOnly} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>{tx("From location", "Lokasi asal")}</Label>
              <StockLocationSelect testId="trf-from" value={form.fromLocationId} onChange={(v) => setForm((p) => ({ ...p, fromLocationId: v }))} placeholder={tx("Source", "Asal")} disabled={formReadOnly} />
            </div>
            <div className="grid gap-2">
              <Label>{tx("To location", "Lokasi tujuan")}</Label>
              <StockLocationSelect testId="trf-to" value={form.toLocationId} onChange={(v) => setForm((p) => ({ ...p, toLocationId: v }))} placeholder={tx("Destination", "Tujuan")} disabled={formReadOnly} />
            </div>
          </div>
          {form.fromLocationId === form.toLocationId ? <p className="text-xs text-destructive">{tx("Source and destination must be different.", "Asal dan tujuan harus berbeda.")}</p> : null}

          <div className="grid gap-2">
            <Label htmlFor="trf-created-by">{tx("Created by", "Dibuat oleh")}</Label>
            <Input id="trf-created-by" value={form.createdBy} onChange={(e) => setForm((p) => ({ ...p, createdBy: e.target.value }))} placeholder="Nama pembuat" disabled={formReadOnly} />
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>{tx("Status", "Status")}</Label>
              <div className="flex h-9 items-center"><StatusBadge status={form.status} /></div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="trf-notes">{tx("Notes", "Catatan")}</Label>
            <Textarea id="trf-notes" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} placeholder={tx("Optional transfer notes", "Catatan transfer (opsional)")} rows={2} disabled={formReadOnly} />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between">
              <Label className="flex items-center gap-1.5"><HistoryIcon className="size-3.5 text-muted-foreground" />{tx("Line items", "Baris item")}</Label>
              {!formReadOnly ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setForm((p) => ({ ...p, lines: [...p.lines, { key: newLineKey(), itemId: "", quantity: "1" }] }))}>
                  <PlusIcon />{tx("Add item", "Tambah item")}
                </Button>
              ) : null}
            </div>

            {form.lines.map((line, index) => {
              const item = itemById.get(line.itemId)
              const qty = Number(line.quantity) || 0
              const exceeds = Boolean(item && qty > item.quantity)
              return (
                <div key={line.key} className="grid gap-2 rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted-foreground">{tx(`Line ${index + 1}`, `Baris ${index + 1}`)}</span>
                    {!formReadOnly && form.lines.length > 1 ? (
                      <Button type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground" onClick={() => setForm((p) => ({ ...p, lines: p.lines.filter((l) => l.key !== line.key) }))}>
                        <Trash2Icon className="size-3.5" /><span className="sr-only">{tx("Remove line", "Hapus baris")}</span>
                      </Button>
                    ) : null}
                  </div>
                  <InventoryProductPicker
                    value={line.itemId}
                    onValueChange={(v) => updateLine(line.key, { itemId: v })}
                    disabled={formReadOnly}
                    placeholder={tx("Search name / SKU…", "Cari nama / SKU…")}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Qty", "Jml")}</Label>
                      <Input type="number" min={0} step="any" inputMode="decimal" value={line.quantity} onChange={(e) => updateLine(line.key, { quantity: e.target.value })} disabled={formReadOnly} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">{tx("Unit", "Satuan")}</Label>
                      <Input value={item?.unit ?? ""} placeholder="—" disabled />
                    </div>
                  </div>
                  {item ? (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {tx("Available (total stock):", "Tersedia (total stok):")} {item.quantity} {item.unit}
                      {exceeds ? <span className="text-amber-600 dark:text-amber-400"> {tx("— exceeds total on hand; per-location stock is not tracked, so this is a hint only.", "— melebihi total stok; stok per lokasi tidak dilacak, ini hanya petunjuk.")}</span> : null}
                    </p>
                  ) : null}
                </div>
              )
            })}
          </div>

          {editingId && editingTransfer ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSendTransfer(editingTransfer.status) ? <Button type="button" variant="outline" size="sm" onClick={() => { if (applyResult(sendTransfer(store, editingTransfer.id), tx("Transfer sent — now in transit", "Transfer dikirim — dalam perjalanan"))) setForm((p) => ({ ...p, status: "in_transit" })) }}><SendIcon />{tx("Send", "Kirim")}</Button> : null}
              {canReceiveTransfer(editingTransfer.status) ? <Button type="button" variant="outline" size="sm" onClick={() => { if (applyResult(receiveTransfer(store, editingTransfer.id), tx("Transfer received — completed", "Transfer diterima — selesai"))) setForm((p) => ({ ...p, status: "completed" })) }}><CheckCircle2Icon />{tx("Receive / complete", "Terima / selesaikan")}</Button> : null}
              {canCancelTransfer(editingTransfer.status) ? <Button type="button" variant="outline" size="sm" onClick={() => { if (applyResult(cancelTransfer(store, editingTransfer.id), tx("Transfer cancelled", "Transfer dibatalkan"))) setForm((p) => ({ ...p, status: "cancelled" })) }}><XCircleIcon />{tx("Cancel", "Batalkan")}</Button> : null}
              {canDeleteTransfer(editingTransfer.status) ? <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={() => onDelete(editingTransfer.id)}><Trash2Icon />{tx("Delete", "Hapus")}</Button> : null}
            </div>
          ) : null}

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <InboxIcon className="mt-0.5 size-3.5 shrink-0" />
            {tx(
              "Sending books transfer-out entries and receiving books transfer-in entries in Movement History. Total item quantity does not change — stock is only relocated.",
              "Mengirim mencatat entri transfer keluar dan menerima mencatat entri transfer masuk di Riwayat pergerakan. Total kuantitas item tidak berubah — stok hanya dipindahkan lokasi.",
            )}
          </p>
        </form>
      </CreateSheet>
    </div>
  )
}
