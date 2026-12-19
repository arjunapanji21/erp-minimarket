"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router-dom"
import {
  CheckCircle2Icon,
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  PlayIcon,
  PlusIcon,
  ScanSearchIcon,
  XCircleIcon,
} from "lucide-react"
import { toast } from "sonner"
import { computeFacetCounts, DataTableFacetedFilter } from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { ShellMainContent } from "@/components/shell-main-content"
import { stockTakingStatusLabel } from "@/components/stock-opname/labels"
import { StockTakingStatusBadge } from "@/components/stock-opname/status-badge"
import { useSessionUser } from "@/hooks/use-session-user"
import { canViewStockOpnameSystemQty } from "@/lib/access-control"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { locationLabel } from "@/lib/movement-store"
import { completeAndPostStockTaking, loadStockTakingForPosting } from "@/lib/stock-taking-complete"
import { STOCK_TAKING_UPDATED_EVENT } from "@/lib/stock-count-queue"
import {
  canCancelSession, canCompleteSession, canDeleteSession, canEditSession, canStartCounting,
  cancelStockTakingSession, deleteStockTakingSession,
  loadStockTakingStore, persistStockTakingStore,
  sessionTotals, sortSessionsNewestFirst, startCountingSession, STOCK_TAKING_STATUSES, STOCK_TAKING_STORAGE_KEY,
  summarizeStockTaking,
  type StockTakingSession, type StockTakingStore,
} from "@/lib/stock-taking-store"
import { cn } from "@/lib/utils"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const STOCK_TAKING_LIST_PATH = "/inventory/stock-taking"

const columnHelper = createResourceColumnHelper<StockTakingSession>()

function fmtQty(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}
function signedQty(value: number): string {
  if (value === 0) return "0"
  return `${value > 0 ? "+" : "−"}${fmtQty(Math.abs(value))}`
}
function signedMoney(value: number): string {
  if (value === 0) return formatMoney(0)
  return `${value > 0 ? "+" : "−"}${formatMoney(Math.abs(value))}`
}

function VarianceText({ value, className }: { value: number; className?: string }) {
  return (
    <span className={cn("tabular-nums font-medium", value > 0 && "text-emerald-600 dark:text-emerald-400", value < 0 && "text-destructive", value === 0 && "text-muted-foreground", className)}>
      {signedQty(value)}
    </span>
  )
}

export function StockTakingPage() {
  const tx = useTx()
  const navigate = useNavigate()
  const sessionUser = useSessionUser()
  const canViewStock = canViewStockOpnameSystemQty(sessionUser.role)
  const [store, setStore] = useState<StockTakingStore>({ sessions: [] })
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])

  useEffect(() => {
    setStore(loadStockTakingStore())
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STOCK_TAKING_STORAGE_KEY || e.key === null) setStore(loadStockTakingStore())
    }
    const onUpdated = () => setStore(loadStockTakingStore())
    window.addEventListener("storage", onStorage)
    window.addEventListener(STOCK_TAKING_UPDATED_EVENT, onUpdated)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(STOCK_TAKING_UPDATED_EVENT, onUpdated)
    }
  }, [])

  const summary = useMemo(() => summarizeStockTaking(store.sessions), [store.sessions])

  const sorted = useMemo(() => sortSessionsNewestFirst(store.sessions), [store.sessions])
  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter((s) =>
      s.number.toLowerCase().includes(q) ||
      locationLabel(s.locationId).toLowerCase().includes(q) ||
      stockTakingStatusLabel(s.status, tx).toLowerCase().includes(q) ||
      s.countedBy.toLowerCase().includes(q) ||
      (s.notes?.toLowerCase().includes(q) ?? false) ||
      s.lines.some((l) => l.name.toLowerCase().includes(q) || l.sku.toLowerCase().includes(q)))
  }, [sorted, query, tx])
  const statusFacets = useMemo(() => computeFacetCounts(queryFiltered, (s) => s.status), [queryFiltered])
  const filtered = useMemo(
    () => queryFiltered.filter((s) => statusFilters.length === 0 || statusFilters.includes(s.status)),
    [queryFiltered, statusFilters])
  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  function commitStore(
    next: StockTakingStore,
    success?: string,
    dirty?: { upsertIds?: string[]; deletedIds?: string[] },
  ) {
    setStore(next)
    if (!persistStockTakingStore(next, dirty)) {
      toast.error(tx("Could not save — storage may be full", "Gagal menyimpan — penyimpanan mungkin penuh"))
    } else if (success) toast.success(success)
  }

  function openCreate() {
    navigate(`${STOCK_TAKING_LIST_PATH}/new`)
  }

  function openEdit(session: StockTakingSession) {
    navigate(`${STOCK_TAKING_LIST_PATH}/${session.id}`)
  }

  function applySimple(
    result: StockTakingStore | { error: string },
    success: string,
    dirty?: { upsertIds?: string[]; deletedIds?: string[] },
  ): boolean {
    if ("error" in result) { toast.error(result.error); return false }
    commitStore(result, success, dirty)
    return true
  }

  function onStart(id: string) {
    if (applySimple(startCountingSession(store, id), tx("Counting started", "Penghitungan dimulai"), { upsertIds: [id] })) {
      navigate(`${STOCK_TAKING_LIST_PATH}/${id}`)
    }
  }

  function onCancel(id: string) {
    applySimple(cancelStockTakingSession(store, id), tx("Session cancelled", "Sesi dibatalkan"), { upsertIds: [id] })
  }

  function onDelete(id: string) {
    applySimple(deleteStockTakingSession(store, id), tx("Session removed", "Sesi dihapus"), { deletedIds: [id] })
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteStockTakingSession(next, id)
      if ("error" in result) continue
      next = result; removed += 1
    }
    if (removed === 0) { toast.error(tx("No sessions could be deleted", "Tidak ada sesi yang bisa dihapus")); return }
    commitStore(
      next,
      tx(
        `${removed} sesi dihapus`,
        `${removed} sesi dihapus`,
      ),
      { deletedIds: ids },
    )
  }

  /** Post a counting session: adjust global inventory + book ledger adjustments. */
  async function onComplete(id: string) {
    // Counts must be at the master and the session reloaded from it before posting.
    const fresh = await loadStockTakingForPosting(id, tx)
    if (!fresh) return
    const posted = completeAndPostStockTaking(fresh, id, tx)
    if (posted) setStore(posted.store)
  }

  const rowActions = useLatestHandlers({ onDelete, onStart, onCancel, onComplete, openEdit })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<StockTakingSession>(),
        columnHelper.accessor("number", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Session #", "No. Sesi")} />,
          cell: ({ row }) => (
            <button type="button" className="text-left font-medium hover:underline" onClick={() => rowActions.openEdit(row.original)}>
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Date", "Tanggal")} />,
          cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{formatTanggal(row.original.date)}</span>,
        }),
        columnHelper.accessor("locationId", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Location", "Lokasi")} />,
          cell: ({ row }) => <span className="font-medium">{locationLabel(row.original.locationId)}</span>,
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Status", "Status")} />,
          cell: ({ row }) => <StockTakingStatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "counted",
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Items Counted", "Item dihitung")} />,
          cell: ({ row }) => {
            const t = sessionTotals(row.original)
            return <span className="tabular-nums text-muted-foreground">{t.countedLines} / {t.totalLines} {tx("items", "item")}</span>
          },
        }),
        ...(canViewStock
          ? [
              columnHelper.display({
                id: "variance",
                header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Total Variance", "Total selisih")} />,
                cell: ({ row }) => {
                  const t = sessionTotals(row.original)
                  if (t.totalLines === 0) return <span className="text-muted-foreground">—</span>
                  return (
                    <div className="grid">
                      <span className="flex items-baseline gap-1">
                        <VarianceText value={t.netVariance} />
                        <span className="text-xs text-muted-foreground">{tx("units", "satuan")}{t.hasCost ? ` · ${signedMoney(t.netVarianceValue)}` : ""}</span>
                      </span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {t.absVariance} {tx("abs", "mutlak")} · {t.varianceLines}{" "}
                        {t.varianceLines === 1 ? tx("variance line", "baris selisih") : tx("variance lines", "baris selisih")}
                      </span>
                    </div>
                  )
                },
              }),
            ]
          : []),
        columnHelper.accessor("countedBy", {
          header: ({ column }) => <ResourceColumnHeader column={column} title={tx("Counted By", "Dihitung oleh")} />,
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.countedBy}</span>,
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const s = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon" onClick={(e) => e.stopPropagation()}>
                    <EllipsisVerticalIcon /><span className="sr-only">{tx("Open menu", "Buka menu")}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => rowActions.openEdit(s)}>{canEditSession(s.status) ? tx("Edit / count", "Edit / hitung") : tx("View details", "Lihat detail")}</DropdownMenuItem>
                  {canStartCounting(s.status) ? <DropdownMenuItem onClick={() => rowActions.onStart(s.id)}><PlayIcon className="size-3.5" />{tx("Start counting", "Mulai hitung")}</DropdownMenuItem> : null}
                  {s.status === "counting" ? <DropdownMenuItem onClick={() => rowActions.openEdit(s)}><ScanSearchIcon className="size-3.5" />{tx("Continue counting", "Lanjut hitung")}</DropdownMenuItem> : null}
                  {canCompleteSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onComplete(s.id)}><CheckCircle2Icon className="size-3.5" />{tx("Complete & post adjustments", "Selesai & posting penyesuaian")}</DropdownMenuItem> : null}
                  {canCancelSession(s.status) ? <DropdownMenuItem onClick={() => rowActions.onCancel(s.id)}><XCircleIcon className="size-3.5" />{tx("Cancel", "Batalkan")}</DropdownMenuItem> : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" disabled={!canDeleteSession(s.status)} onClick={() => rowActions.onDelete(s.id)}>{tx("Delete", "Hapus")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [tx, rowActions, canViewStock],
  )

  const summaryCards = useMemo(() => {
    const cards = [
      {
        label: tx("Sessions This Month", "Sesi bulan ini"),
        value: summary.sessionsThisMonth as string | number,
        hint: tx("excluding cancelled", "tidak termasuk dibatalkan"),
        icon: ClipboardCheckIcon,
      },
      {
        label: tx("In Progress", "Sedang berjalan"),
        value: summary.inProgressCount,
        hint: tx("currently counting", "sedang dihitung"),
        icon: ScanSearchIcon,
      },
      {
        label: tx("Completed", "Selesai"),
        value: summary.completedCount,
        hint: tx("posted to inventory", "diposting ke persediaan"),
        icon: CheckCircle2Icon,
      },
    ]
    if (canViewStock) {
      cards.push({
        label: tx("Total Variance This Month", "Total selisih bulan ini"),
        value: `${fmtQty(summary.varianceUnitsThisMonth)} ${tx("units", "satuan")}`,
        hint:
          summary.varianceValueThisMonth > 0
            ? tx(
                `${formatMoney(summary.varianceValueThisMonth)} absolute variance value`,
                `${formatMoney(summary.varianceValueThisMonth)} nilai selisih mutlak`,
              )
            : tx("posted sessions only", "hanya sesi ter-posting"),
        icon: FileTextIcon,
      })
    }
    return cards
  }, [summary, tx, canViewStock])

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{tx("Stock Taking", "Stok Opname")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "Scan or search items, enter physical qty on the numpad, review variance, then post adjustments to Item Master.",
                  "Scan atau cari item, isi qty fisik di numpad, tinjau selisih, lalu posting penyesuaian ke Master Item.",
                )}
              </p>
            </div>
            <Button size="sm" className="h-11 sm:h-7" onClick={openCreate}><PlusIcon />{tx("New Session", "Sesi Baru")}</Button>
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
              <h3 className="text-base font-semibold tracking-tight">{tx("Sessions", "Daftar sesi")}</h3>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "New session → scan/search → numpad qty → complete to post counts to inventory and the movement ledger.",
                  "Sesi baru → scan/cari → qty di numpad → selesai untuk posting ke persediaan dan buku pergerakan.",
                )}
              </p>
            </div>
            <ResourceDataTable
              data={filtered} dateFilter={DATE_FILTERS.stockTaking}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder={tx("Search ST, location, item, SKU…", "Cari ST, lokasi, item, SKU…")}
              batchEntityName={tx("session", "sesi")}
              onBatchDelete={onBulkDelete}
              addLabel={tx("New Session", "Sesi Baru")}
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title={tx("Status", "Status")}
                    options={STOCK_TAKING_STATUSES.map((s) => ({
                      value: s.value,
                      label: stockTakingStatusLabel(s.value, tx),
                    }))}
                    value={statusFilters}
                    onValueChange={setStatusFilters}
                    facets={statusFacets}
                  />
                  {isFiltered ? <DataTableToolbarReset onReset={() => { setQuery(""); setStatusFilters([]) }} /> : null}
                </div>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground">
            {tx(
              "Note: Item Master tracks one global quantity per item. Completing a session sets that quantity to the counted qty for every counted line, so POS availability stays in sync. Variance lines are booked as signed Adjustment entries in Movement & Transfers.",
              "Catatan: Master Item menyimpan satu qty global per item. Menyelesaikan sesi mengatur qty tersebut ke qty hitung untuk setiap baris yang dihitung, sehingga ketersediaan POS tetap selaras. Baris selisih dicatat sebagai entri Penyesuaian bertanda di Pergerakan & Transfer.",
            )}
          </p>
        </div>
      </ShellMainContent>

    </div>
  )
}
