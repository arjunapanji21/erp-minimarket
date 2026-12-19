"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import { useTx } from "@/lib/i18n"
import {
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  InboxIcon,
  PackageCheckIcon,
  PlusIcon,
  PrinterIcon,
  XCircleIcon,
} from "lucide-react"
import { ItemBarcodeLabelDialog } from "@/components/item-barcode-labels/item-barcode-label-dialog"
import {
  buildLabelLinesFromGr,
  type ItemBarcodeLabelLine,
} from "@/lib/item-barcode-label"
import { toast } from "sonner"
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
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { ShellMainContent } from "@/components/shell-main-content"
import { useCoalescedStore } from "@/lib/store-snapshots"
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
import {
  canCancelGr,
  canDeleteGr,
  canEditGr,
  canPostGr,
  canReverseGr,
  cancelGoodsReceipt,
  deleteGoodsReceipt,
  GR_STATUSES,
  GR_STORAGE_KEY,
  grReceivedSummary,
  grStatusLabel,
  listReceivablePos,
  loadGrStore,
  persistGrStore,
  postGoodsReceipt,
  sortReceiptsNewestFirst,
  summarizeGr,
  type GoodsReceipt,
  type GrStatus,
  type GrStore,
} from "@/lib/gr-store"
import { grNumberHasJournal, postGrToAccountsPayable } from "@/lib/gr-ap-bridge"
import { reverseGoodsReceiptFully } from "@/lib/gr-reversal"
import { GrReverseDialog } from "@/components/goods-receipt/gr-reverse-dialog"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { loadInventory } from "@/lib/inventory-store"
import { loadPoStore, PO_STORAGE_KEY } from "@/lib/po-store"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<GoodsReceipt>()

/** A cancelled receipt that already has journals keeps its audit trail (cannot be deleted). */
function hasGrPostings(receipt: GoodsReceipt): boolean {
  return receipt.status === "cancelled" && grNumberHasJournal(receipt.number)
}

function statusLabelTx(
  status: GrStatus,
  tx: (en: string, id: string) => string,
): string {
  if (status === "posted") return tx("Posted", "Diposting")
  if (status === "cancelled") return tx("Cancelled", "Dibatalkan")
  if (status === "reversed") return tx("Reversed", "Dibalik")
  return tx("Draft", "Draft")
}

function StatusBadge({ status }: { status: GrStatus }) {
  const tx = useTx()
  const label = statusLabelTx(status, tx)
  if (status === "posted") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <PackageCheckIcon className="size-3.5" />
        {label}
      </Badge>
    )
  }
  if (status === "cancelled" || status === "reversed") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {label}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {label}
    </Badge>
  )
}

export function GoodsReceiptPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const coalescedStore = useCoalescedStore("goods-receipts", loadGrStore, {
    storageKeys: [GR_STORAGE_KEY],
  })
  const [store, setStore] = useState<GrStore>(coalescedStore)
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pendingPoCount, setPendingPoCount] = useState(0)
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [labelDialogOpen, setLabelDialogOpen] = useState(false)
  const [labelLines, setLabelLines] = useState<ItemBarcodeLabelLine[]>([])
  const [reverseTargetId, setReverseTargetId] = useState<string | null>(null)

  function openLabelPrint(receipt: GoodsReceipt) {
    let inventory: ReturnType<typeof loadInventory> = []
    try {
      inventory = loadInventory()
    } catch {
      inventory = []
    }
    setLabelLines(buildLabelLinesFromGr(receipt, inventory))
    setLabelDialogOpen(true)
  }

  function refreshMeta() {
    try {
      setPendingPoCount(
        loadPoStore().orders.filter(
          (item) => item.status === "sent" || item.status === "partial",
        ).length,
      )
    } catch {
      setPendingPoCount(listReceivablePos().length)
    }
  }

  useEffect(() => {
    setStore(coalescedStore)
  }, [coalescedStore])

  useEffect(() => {
    refreshMeta()
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === PO_STORAGE_KEY ||
        event.key === GR_STORAGE_KEY ||
        event.key === null
      ) {
        refreshMeta()
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const summary = useMemo(
    () => summarizeGr(store.receipts, pendingPoCount),
    [store.receipts, pendingPoCount],
  )

  const sorted = useMemo(
    () => sortReceiptsNewestFirst(store.receipts),
    [store.receipts],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((item) => {
      const directMatch =
        !item.poId &&
        (q.includes("langsung") || q.includes("direct") || q === "—")
      return (
        directMatch ||
        item.number.toLowerCase().includes(q) ||
        item.poNumber.toLowerCase().includes(q) ||
        item.vendor.toLowerCase().includes(q) ||
        grStatusLabel(item.status).toLowerCase().includes(q) ||
        statusLabelTx(item.status, tx).toLowerCase().includes(q) ||
        (item.notes?.toLowerCase().includes(q) ?? false) ||
        item.lines.some((line) => line.description.toLowerCase().includes(q))
      )
    })
  }, [sorted, query, tx])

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

  function commitStore(next: GrStore) {
    setStore(next)
    persistGrStore(next)
    refreshMeta()
  }

  function openCreate() {
    navigate("/procurement/goods-receipt/new")
  }

  function openEdit(receipt: GoodsReceipt) {
    navigate(`/procurement/goods-receipt/${receipt.id}`)
  }

  function onDelete(id: string) {
    const target = store.receipts.find((r) => r.id === id)
    const result = deleteGoodsReceipt(store, id, { hasPostings: target ? hasGrPostings(target) : false })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(tx("Goods receipt removed", "Penerimaan dihapus"))
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const target = next.receipts.find((r) => r.id === id)
      const result = deleteGoodsReceipt(next, id, { hasPostings: target ? hasGrPostings(target) : false })
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error(tx("No receipts could be deleted", "Tidak ada penerimaan yang bisa dihapus"))
      return
    }
    toast.success(
      tx(`${removed} penerimaan dihapus`, `${removed} penerimaan dihapus`),
    )
  }

  function onPost(id: string) {
    const result = postGoodsReceipt(store, id, { numberHasJournal: grNumberHasJournal })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result.store)
    try {
      loadInventory()
    } catch {
      /* ignore */
    }
    const posted = result.store.receipts.find((r) => r.id === id)
    let apNote = ""
    if (posted) {
      const ap = postGrToAccountsPayable(posted)
      if (ap.ok) {
        apNote = tx(
          ` AP ${ap.billNumber} (${ap.status}) · ${formatMoney(ap.amount, loadCurrencySettings())}.`,
          ` Utang ${ap.billNumber} (${ap.status}) · ${formatMoney(ap.amount, loadCurrencySettings())}.`,
        )
      } else if ("skipped" in ap && ap.skipped) {
        apNote = ` ${ap.reason}`
      } else if ("error" in ap) {
        apNote = tx(` AP skipped: ${ap.error}`, ` AP dilewati: ${ap.error}`)
      }
    }
    toast.success(tx("Goods receipt posted", "Penerimaan diposting"), {
      description: tx(
        `Stock +${result.baseUnitsAdded} base units across ${result.stockLines} item(s).${apNote}`,
        `Stok +${result.baseUnitsAdded} satuan dasar pada ${result.stockLines} item.${apNote}`,
      ),
    })
    if (posted) openLabelPrint(posted)
  }

  function onCancel(id: string) {
    const result = cancelGoodsReceipt(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(tx("Goods receipt cancelled", "Penerimaan dibatalkan"))
  }

  function onReverse(id: string) {
    setReverseTargetId(id)
  }

  function confirmReverse(reason: string) {
    const id = reverseTargetId
    setReverseTargetId(null)
    if (!id) return
    const result = reverseGoodsReceiptFully(store, id, { reason })
    if (!result.ok) {
      toast.error(result.error, {
        description: result.summary.length > 0 ? result.summary.join("; ") : undefined,
      })
      return
    }
    commitStore(result.store)
    toast.success(tx("Receipt reversed", "Penerimaan dibalik"), {
      description: result.summary.join("; ") || undefined,
    })
  }

  const rowActions = useLatestHandlers({
    onDelete,
    openEdit,
    onPost,
    onReverse,
    onCancel,
    openLabelPrint,
  })

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<GoodsReceipt>(),
        columnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("GR #", "No. GR")} />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="text-left font-medium hover:underline"
              onClick={() => rowActions.openEdit(row.original)}
            >
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("poNumber", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("PO", "PO")} />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">
              {row.original.poId
                ? row.original.poNumber
                : tx("Direct", "Langsung")}
            </span>
          ),
        }),
        columnHelper.accessor("vendor", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Vendor", "Vendor")} />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.vendor}</span>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Status", "Status")} />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "qty",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Received", "Diterima")} />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {grReceivedSummary(row.original)}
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
                    <span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => rowActions.openEdit(item)}>
                    {canEditGr(item.status)
                      ? tx("Edit", "Edit")
                      : tx("View details", "Lihat detail")}
                  </DropdownMenuItem>
                  {canPostGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onPost(item.id)}>
                      <ClipboardCheckIcon className="size-3.5" />
                      {tx("Post receipt", "Posting penerimaan")}
                    </DropdownMenuItem>
                  ) : null}
                  {item.status === "posted" ? (
                    <DropdownMenuItem
                      onClick={() => rowActions.openLabelPrint(item)}
                    >
                      <PrinterIcon className="size-3.5" />
                      {tx("Print labels", "Cetak label")}
                    </DropdownMenuItem>
                  ) : null}
                  {canReverseGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onReverse(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      {tx("Reverse receipt", "Batalkan & balik penerimaan")}
                    </DropdownMenuItem>
                  ) : null}
                  {canCancelGr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onCancel(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      {tx("Cancel draft", "Batalkan draft")}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!canDeleteGr(item.status, { hasPostings: hasGrPostings(item) })}
                    onClick={() => rowActions.onDelete(item.id)}
                  >
                    {tx("Delete", "Hapus")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [tx, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Goods Receipt", "Penerimaan Barang")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Open a full receiving note to enter lines quickly, then post to update stock.",
                  "Buka nota penerimaan penuh untuk entri baris cepat, lalu posting untuk memperbarui stok.",
                )}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              {tx("New receipt", "Penerimaan baru")}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <InboxIcon className="size-3.5" />
                  {tx("Pending against POs", "Menunggu dari PO")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.pendingPoCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("open POs awaiting receipt", "PO terbuka menunggu penerimaan")}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <FileTextIcon className="size-3.5" />
                  {tx("Draft receipts", "Draft penerimaan")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.draftCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("not yet posted", "belum diposting")}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <PackageCheckIcon className="size-3.5" />
                  {tx("Posted this month", "Diposting bulan ini")}
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.postedThisMonthCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {tx("confirmed receipts this month", "penerimaan terkonfirmasi bulan ini")}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                {tx("Receipts", "Daftar penerimaan")}
              </h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "New receipt opens a dedicated note page with keyboard-friendly line entry.",
                  "Penerimaan baru membuka halaman nota khusus dengan entri baris ramah keyboard.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={filtered} dateFilter={DATE_FILTERS.goodsReceipt}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tx(
                "Search GR, PO, vendor, item…",
                "Cari GR, PO, vendor, item…",
              )}
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              paginateClientSide
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="penerimaan"
              onBatchDelete={onBulkDelete}
              addLabel={tx("New receipt", "Penerimaan baru")}
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title={tx("Status", "Status")}
                    options={GR_STATUSES.map((s) => ({
                      value: s.value,
                      label: statusLabelTx(s.value, tx),
                    }))}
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

      <GrReverseDialog
        receipt={store.receipts.find((r) => r.id === reverseTargetId) ?? null}
        open={reverseTargetId !== null}
        onOpenChange={(open) => {
          if (!open) setReverseTargetId(null)
        }}
        onConfirm={confirmReverse}
      />

      <ItemBarcodeLabelDialog
        open={labelDialogOpen}
        onOpenChange={setLabelDialogOpen}
        lines={labelLines}
        title={tx("Print barcode labels", "Cetak label barcode")}
        description={tx(
          "Default qty = received qty. Edit before printing.",
          "Qty default = qty diterima. Edit sebelum cetak.",
        )}
      />
    </div>
  )
}
