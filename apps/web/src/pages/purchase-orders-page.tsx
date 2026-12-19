"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  CheckCircle2Icon,
  CircleDotIcon,
  EllipsisVerticalIcon,
  InboxIcon,
  PackageCheckIcon,
  PlusIcon,
  PrinterIcon,
  SendIcon,
  Share2Icon,
  ShoppingCartIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import { PoStatusBadge } from "@/components/po-status-badge"
import { usePoPrintShare } from "@/components/use-po-print-share"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { ShellMainContent } from "@/components/shell-main-content"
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
import {
  canCancelPo,
  canClosePo,
  canEditPo,
  canMarkPartial,
  canMarkReceived,
  canSendPo,
  cancelPurchaseOrder,
  closePurchaseOrder,
  deletePurchaseOrder,
  formatPoMoney,
  loadPoStore,
  markPurchaseOrderPartial,
  markPurchaseOrderReceived,
  persistPoStore,
  PO_STATUSES,
  poStatusLabel,
  poTotal,
  sendPurchaseOrder,
  sortOrdersNewestFirst,
  summarizePo,
  type PoStore,
  type PurchaseOrder,
} from "@/lib/po-store"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<PurchaseOrder>()

export function PurchaseOrdersPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const [store, setStore] = useState<PoStore>({ orders: [] })
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })

  useEffect(() => {
    setStore(loadPoStore())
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

  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  function commitStore(next: PoStore) {
    setStore(next)
    persistPoStore(next)
  }

  function openCreate() {
    navigate("/procurement/purchase-orders/new")
  }

  function openEdit(order: PurchaseOrder) {
    navigate(`/procurement/purchase-orders/${order.id}`)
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

  const poPrint = usePoPrintShare()
  const rowActions = useLatestHandlers({ onPrint: poPrint.onPrint, onShareOwner: poPrint.onShare, onSend, onDelete, onClose, onMarkPartial, onMarkReceived, onCancel })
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
          cell: ({ row }) => <PoStatusBadge status={row.original.status} />,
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
                  <DropdownMenuItem onClick={() => void rowActions.onPrint(item)}>
                    <PrinterIcon className="size-3.5" />
                    Cetak
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void rowActions.onShareOwner(item)}>
                    <Share2Icon className="size-3.5" />
                    Kirim ke owner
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

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className={cn("@container/main flex flex-1 flex-col gap-2", poPrint.printingOrder && "print:hidden")}>
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Purchase Orders", "Pesanan Pembelian")}
              </h2>
              <p className="text-sm text-muted-foreground">
                Terbitkan PO ke pemasok, pantau status penerimaan, dan gunakan Penerimaan Barang untuk penerimaan resmi.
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
                Buka baris untuk melihat atau mengubah.
              </p>
            </div>
            <ResourceDataTable
              data={filtered} dateFilter={DATE_FILTERS.purchaseOrder}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari PO, pemasok, item…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              paginateClientSide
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
      {poPrint.printDocument}
    </div>
  )
}
