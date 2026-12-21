"use client"

import { translateKnownLabel } from "@/lib/i18n"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  ActivityIcon,
  DownloadIcon,
  FlaskConicalIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import { Avatar, AvatarFallback } from "@starter/ui/avatar"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { cn } from "@/lib/utils"
import {
  isMonthToDate,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import { downloadCsv } from "@/lib/valuation-store"
import {
  auditActionLabel,
  clearLogs,
  deleteEntries,
  withoutHiddenAuditEntries,
  filterAuditEntries,
  formatAuditTimestamp,
  formatRelativeTime,
  loadEntries,
  normalizeEntry,
  recordAudit,
  summarizeAuditEntries,
  AUDIT_LOG_UPDATED_EVENT,
  AUDIT_RETENTION_LIMIT,
  type AuditAction,
  type AuditEntry,
} from "@/lib/audit-store"
import { businessDate } from "@/lib/business-day"
import { AUDIT_HYDRATE_LIMIT } from "@/lib/business-collections"
import { mergeById } from "@/lib/master-history"
import { LoadMoreFromMaster, useMasterHistoryPages } from "@/components/load-more-from-master"

const ACTION_BADGE_STYLES: Record<string, string> = {
  create: "border-green-200 bg-green-100/40 text-green-900 dark:text-green-200",
  update: "border-blue-200 bg-blue-100/40 text-blue-900 dark:text-blue-200",
  delete: "border-red-200 bg-red-100/40 text-red-900 dark:text-red-200",
  approve: "border-emerald-200 bg-emerald-100/40 text-emerald-900 dark:text-emerald-200",
  reject: "border-rose-200 bg-rose-100/40 text-rose-900 dark:text-rose-200",
  login: "border-slate-300 bg-slate-200/40 text-slate-800 dark:text-slate-200",
  logout: "border-slate-300 bg-slate-200/40 text-slate-800 dark:text-slate-200",
  export: "border-amber-200 bg-amber-100/40 text-amber-900 dark:text-amber-200",
  print: "border-amber-200 bg-amber-100/40 text-amber-900 dark:text-amber-200",
  activate: "border-teal-200 bg-teal-100/40 text-teal-900 dark:text-teal-200",
  "status-change": "border-cyan-200 bg-cyan-100/40 text-cyan-900 dark:text-cyan-200",
  "settings-change": "border-violet-200 bg-violet-100/40 text-violet-900 dark:text-violet-200",
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  )
}

function ActionBadge({ action }: { action: AuditAction }) {
  return (
    <Badge
      variant="outline"
      className={cn("px-1.5 whitespace-nowrap", ACTION_BADGE_STYLES[action] ?? "bg-muted/40")}
    >
      {auditActionLabel(action)}
    </Badge>
  )
}

/** Whole-cell button so a row "click" opens the detail sheet (ResourceDataTable has no onRowClick). */
function RowButton({ onClick, children, className }: { onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("block w-full cursor-pointer text-left", className)}
      title="Lihat detail kejadian"
    >
      {children}
    </button>
  )
}

const columnHelper = createResourceColumnHelper<AuditEntry>()

/** Nama modul audit tersimpan dalam bahasa Inggris (kunci data) — tampilkan versi Indonesia. */
const moduleLabel = (module: string) => translateKnownLabel(module, "id")

export function AuditLogsPanel() {
  const [localEntries, setEntries] = useState<AuditEntry[]>(() => loadEntries())
  // Riwayat lama (di luar 500 terbaru) dimuat per halaman dari master (B31).
  const history = useMasterHistoryPages<AuditEntry>({
    collection: "audit_logs",
    startOffset: AUDIT_HYDRATE_LIMIT,
    normalize: normalizeEntry,
  })
  const entries = useMemo(
    () => withoutHiddenAuditEntries(mergeById(localEntries, history.rows)),
    [localEntries, history.rows],
  )
  const [query, setQuery] = useState("")
  const [actionFilters, setActionFilters] = useState<string[]>([])
  const [moduleFilters, setModuleFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [range, setRange] = useState<PeriodRange | null>(() => monthToDateRange())
  const [selected, setSelected] = useState<AuditEntry | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(
    null,
  )

  // Refresh when anything (this panel, login/logout, instrumentation) records an event.
  useEffect(() => {
    const sync = () => setEntries(loadEntries())
    sync()
    window.addEventListener(AUDIT_LOG_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(AUDIT_LOG_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const summary = useMemo(() => summarizeAuditEntries(entries), [entries])

  const filtered = useMemo(
    () =>
      filterAuditEntries(entries, {
        query,
        actions: actionFilters,
        modules: moduleFilters,
        range,
      }),
    [entries, query, actionFilters, moduleFilters, range],
  )

  const actionOptions = useMemo(
    () =>
      [...new Set(entries.map((e) => e.action))].map((action) => ({
        label: auditActionLabel(action),
        value: action,
      })),
    [entries],
  )
  const moduleOptions = useMemo(
    () =>
      [...new Set(entries.map((e) => e.module))]
        .sort()
        .map((module) => ({ label: moduleLabel(module), value: module })),
    [entries],
  )
  const actionFacets = useMemo(() => computeFacetCounts(filtered, (e) => e.action), [filtered])
  const moduleFacets = useMemo(() => computeFacetCounts(filtered, (e) => e.module), [filtered])

  const hasFilters = Boolean(
    query ||
      actionFilters.length ||
      moduleFilters.length ||
      range === null ||
      (range && !isMonthToDate(range)),
  )

  function resetFilters() {
    setQuery("")
    setActionFilters([])
    setModuleFilters([])
    setRange(monthToDateRange())
  }

  function onExportCsv() {
    // Exports the full filtered set (not just the visible page), company preamble via downloadCsv.
    const stamp = businessDate(new Date())
    downloadCsv(
      `audit-logs-${stamp}.csv`,
      ["Waktu (ISO)", "Waktu", "Pelaku", "Username", "Peran", "Aksi", "Modul", "Entitas", "Detail"],
      filtered.map((e) => [
        e.at,
        formatAuditTimestamp(e.at),
        e.actor.name,
        e.actor.username,
        e.actor.role ?? "",
        auditActionLabel(e.action),
        e.module,
        e.entity,
        e.details,
      ]),
      { title: "Log Audit" },
    )
    toast.success(
      `${filtered.length} kejadian audit diekspor`,
    )
    // Recorded after the download so this export event lands in the log for the next view.
    recordAudit({
      action: "export",
      module: "Settings",
      entity: "Audit Log",
      details: `${filtered.length} kejadian audit diekspor ke CSV.`,
      metadata: { format: "csv", rows: filtered.length },
    })
  }

  function onTestEvent() {
    const entry = recordAudit({
      action: "settings-change",
      module: "Settings",
      entity: "Audit Log",
      details: "Kejadian uji dicatat dari panel Log Audit.",
      metadata: { source: "audit-logs-panel", test: true },
    })
    toast.success("Kejadian uji tercatat", { description: `${entry.actor.name} · baru saja` })
  }

  function onClearLogs() {
    const next = clearLogs()
    setEntries(next)
    setSelected(null)
    setClearOpen(false)
    toast.success("Tampilan log dikosongkan di perangkat ini", {
      description: "Log lengkap tetap tersimpan di master (tidak bisa dihapus). Satu entri pencatatan ditambahkan.",
    })
  }

  function onBatchDelete(ids: string[]) {
    if (ids.length === 0) return
    setPendingDeleteIds(ids)
  }

  function confirmDeleteSelected() {
    if (!pendingDeleteIds?.length) return
    const count = pendingDeleteIds.length
    const next = deleteEntries(pendingDeleteIds)
    setEntries(next)
    setSelected((prev) =>
      prev && pendingDeleteIds.includes(prev.id) ? null : prev,
    )
    setPendingDeleteIds(null)
    toast.success(
      count === 1 ? "1 entri disembunyikan di perangkat ini" : `${count} entri disembunyikan di perangkat ini`,
    )
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<AuditEntry>(),
        columnHelper.accessor("at", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Waktu" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)}>
              <span className="block whitespace-nowrap tabular-nums">{formatAuditTimestamp(row.original.at)}</span>
              <span className="block text-xs text-muted-foreground">{formatRelativeTime(row.original.at)}</span>
            </RowButton>
          ),
        }),
        columnHelper.display({
          id: "actor",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pelaku" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)}>
              <span className="flex items-center gap-2">
                <Avatar className="size-7">
                  <AvatarFallback className="text-[10px]">{initials(row.original.actor.name)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{row.original.actor.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{row.original.actor.username}
                    {row.original.actor.role ? ` · ${row.original.actor.role}` : ""}
                  </span>
                </span>
              </span>
            </RowButton>
          ),
        }),
        columnHelper.accessor("action", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Aksi" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)} className="w-auto">
              <ActionBadge action={row.original.action} />
            </RowButton>
          ),
        }),
        columnHelper.accessor("module", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Modul" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)}>
              <span className="text-muted-foreground">{moduleLabel(row.original.module)}</span>
            </RowButton>
          ),
        }),
        columnHelper.accessor("entity", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Entitas" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)}>
              <span className="font-medium">{row.original.entity}</span>
            </RowButton>
          ),
        }),
        columnHelper.accessor("details", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Detail" />,
          cell: ({ row }) => (
            <RowButton onClick={() => setSelected(row.original)}>
              <span className="block max-w-72 truncate text-muted-foreground" title={row.original.details}>
                {row.original.details}
              </span>
            </RowButton>
          ),
        }),
      ]),
    [],
  )

  const statCards = [
    { label: "Total kejadian", value: summary.total, hint: `Cache ${AUDIT_RETENTION_LIMIT} terbaru · arsip lengkap di master`, icon: ActivityIcon },
    { label: "Hari ini", value: summary.today, hint: "Kejadian sejak pukul 00.00", icon: ActivityIcon },
    { label: "Pengguna aktif", value: summary.activeActors, hint: "Pengguna berbeda, 7 hari terakhir", icon: UsersIcon },
    { label: "Kejadian keamanan", value: summary.securityEvents, hint: "Masuk, keluar & aktivasi", icon: ShieldCheckIcon },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onTestEvent}>
          <FlaskConicalIcon data-icon="inline-start" />
          Kejadian uji
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onExportCsv}>
          <DownloadIcon data-icon="inline-start" />
          Ekspor CSV
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="text-destructive hover:text-destructive"
          onClick={() => setClearOpen(true)}
        >
          <Trash2Icon data-icon="inline-start" />
          Kosongkan tampilan
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((card) => (
          <Card key={card.label}>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-1.5">
                <card.icon className="size-3.5" />
                {card.label}
              </CardDescription>
              <CardTitle className="text-2xl tabular-nums">{card.value}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">{card.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <ResourceDataTable
        data={filtered}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Cari pelaku, entitas, detail…"
        initialPageSize={25}
        pageSizes={[10, 25, 50, 100]}
        paginateClientSide
        pagination={pagination}
        onPaginationChange={setPagination}
        batchEntityName="kejadian"
        onBatchDelete={onBatchDelete}
        showToolbarAddButton={false}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter title="Aksi" options={actionOptions} value={actionFilters} onValueChange={setActionFilters} facets={actionFacets} />
            <DataTableFacetedFilter title="Modul" options={moduleOptions} value={moduleFilters} onValueChange={setModuleFilters} facets={moduleFacets} />
            <PeriodDateRangePicker
              value={range ?? monthToDateRange()}
              onChange={setRange}
              allowAllTime
              isAllTime={range === null}
              onClear={() => setRange(null)}
              className="h-8 min-w-[11rem]"
            />
            {hasFilters ? <DataTableToolbarReset onReset={resetFilters} /> : null}
          </div>
        }
      />

      <LoadMoreFromMaster
        shown={entries.length}
        total={history.total}
        loading={history.loading}
        error={history.error}
        onLoadMore={() => void history.loadMore()}
      />
      <p className="text-xs text-muted-foreground">
        {AUDIT_RETENTION_LIMIT} event terbaru di-cache di perangkat ini; arsip lengkap tersimpan permanen di
        master (muat lebih banyak untuk melihat yang lebih lama). Klik event untuk detail.
      </p>

      <ResponsiveDialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null) }}>
        <ResponsiveDialogContent size="md">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>Detail kejadian</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {selected ? `${auditActionLabel(selected.action)} · ${moduleLabel(selected.module)}` : ""}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {selected ? (
            <ResponsiveDialogBody className="space-y-4">
              <div className="flex items-center gap-3">
                <Avatar className="size-9">
                  <AvatarFallback>{initials(selected.actor.name)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate font-medium">{selected.actor.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    @{selected.actor.username}
                    {selected.actor.role ? ` · ${selected.actor.role}` : ""}
                  </p>
                </div>
                <span className="ms-auto">
                  <ActionBadge action={selected.action} />
                </span>
              </div>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Waktu</dt>
                  <dd className="tabular-nums">{formatAuditTimestamp(selected.at)} ({formatRelativeTime(selected.at)})</dd>
                  <dd className="font-mono text-xs text-muted-foreground">{selected.at}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Modul</dt>
                  <dd>{moduleLabel(selected.module)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Entitas</dt>
                  <dd className="font-medium">{selected.entity}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Detail</dt>
                  <dd className="text-muted-foreground">{selected.details}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">ID kejadian</dt>
                  <dd className="font-mono text-xs break-all">{selected.id}</dd>
                </div>
                {selected.metadata ? (
                  <div>
                    <dt className="text-xs text-muted-foreground">Metadata</dt>
                    <dd>
                      <pre className="max-h-64 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs whitespace-pre-wrap break-words">
                        {JSON.stringify(selected.metadata, null, 2)}
                      </pre>
                    </dd>
                  </div>
                ) : null}
              </dl>
            </ResponsiveDialogBody>
          ) : null}
        </ResponsiveDialogContent>
      </ResponsiveDialog>

      <Dialog open={clearOpen} onOpenChange={setClearOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kosongkan tampilan audit log di perangkat ini?</DialogTitle>
            <DialogDescription>
              {entries.length} entri disembunyikan dari tampilan perangkat ini saja. Audit log
              lengkap tetap tersimpan di master dan tidak bisa dihapus (append-only), tetap bisa
              diekspor dari master. Satu entri “tampilan dikosongkan” dicatat untuk jejak audit.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setClearOpen(false)}>
              Batal
            </Button>
            <Button type="button" variant="destructive" onClick={onClearLogs}>
              Kosongkan tampilan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingDeleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteIds(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingDeleteIds?.length === 1
                ? "Sembunyikan entri ini dari perangkat ini?"
                : `Sembunyikan ${pendingDeleteIds?.length ?? 0} entri dari perangkat ini?`}
            </DialogTitle>
            <DialogDescription>
              Entri hanya disembunyikan dari tampilan perangkat ini. Master tetap menyimpan
              audit log lengkap (append-only). Satu entri pencatatan ditambahkan.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingDeleteIds(null)}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={confirmDeleteSelected}
            >
              <Trash2Icon data-icon="inline-start" />
              {pendingDeleteIds?.length === 1
                ? "Sembunyikan"
                : `Sembunyikan ${pendingDeleteIds?.length ?? 0} entri`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
