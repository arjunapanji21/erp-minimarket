"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CircleCheckIcon,
  EllipsisVerticalIcon,
  LoaderIcon,
  PlusIcon,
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
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const REPORTS_KEY = "starter.reports"

type ReportCadence = "once" | "daily" | "weekly" | "monthly"
type ReportStatus = "draft" | "scheduled" | "ready" | "failed"

type Report = {
  id: string
  title: string
  owner: string
  cadence: ReportCadence
  status: ReportStatus
  updatedAt: string
}

const SEED_REPORTS: Report[] = [
  {
    id: "1",
    title: "Weekly sync health",
    owner: "Eddie Lake",
    cadence: "weekly",
    status: "ready",
    updatedAt: "2026-10-18",
  },
  {
    id: "2",
    title: "Offline adoption funnel",
    owner: "Jamik Tashpulatov",
    cadence: "daily",
    status: "scheduled",
    updatedAt: "2026-10-17",
  },
  {
    id: "3",
    title: "Team capacity snapshot",
    owner: "Demo User",
    cadence: "monthly",
    status: "draft",
    updatedAt: "2026-10-15",
  },
  {
    id: "4",
    title: "SQLite storage audit",
    owner: "Alex Rivera",
    cadence: "once",
    status: "failed",
    updatedAt: "2026-10-14",
  },
]

function loadReports(): Report[] {
  try {
    const raw = localStorage.getItem(REPORTS_KEY)
    if (!raw) return SEED_REPORTS
    const parsed = JSON.parse(raw) as Report[]
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : SEED_REPORTS
  } catch {
    return SEED_REPORTS
  }
}

function persistReports(reports: Report[]) {
  localStorage.setItem(REPORTS_KEY, JSON.stringify(reports))
}

function cadenceLabel(cadence: ReportCadence) {
  switch (cadence) {
    case "once":
      return "Once"
    case "daily":
      return "Daily"
    case "weekly":
      return "Weekly"
    case "monthly":
      return "Monthly"
  }
}

function statusLabel(status: ReportStatus) {
  switch (status) {
    case "draft":
      return "Draft"
    case "scheduled":
      return "Scheduled"
    case "ready":
      return "Ready"
    case "failed":
      return "Failed"
  }
}

const REPORT_STATUSES: { label: string; value: ReportStatus }[] = [
  { label: "Draft", value: "draft" },
  { label: "Scheduled", value: "scheduled" },
  { label: "Ready", value: "ready" },
  { label: "Failed", value: "failed" },
]

const REPORT_CADENCES: { label: string; value: ReportCadence }[] = [
  { label: "Once", value: "once" },
  { label: "Daily", value: "daily" },
  { label: "Weekly", value: "weekly" },
  { label: "Monthly", value: "monthly" },
]

const columnHelper = createResourceColumnHelper<Report>()

export function ReportsPage() {
  const [reports, setReports] = useState<Report[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [cadenceFilters, setCadenceFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [title, setTitle] = useState("")
  const [owner, setOwner] = useState("")
  const [cadence, setCadence] = useState<ReportCadence>("weekly")
  const [status, setStatus] = useState<ReportStatus>("draft")

  useEffect(() => {
    setReports(loadReports())
  }, [])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return reports
    return reports.filter(
      (report) =>
        report.title.toLowerCase().includes(q) ||
        report.owner.toLowerCase().includes(q),
    )
  }, [reports, query])

  const statusFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (report) =>
          cadenceFilters.length === 0 ||
          cadenceFilters.includes(report.cadence),
      ),
    [queryFiltered, cadenceFilters],
  )

  const cadenceFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (report) =>
          statusFilters.length === 0 || statusFilters.includes(report.status),
      ),
    [queryFiltered, statusFilters],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(statusFacetSource, (report) => report.status),
    [statusFacetSource],
  )

  const cadenceFacets = useMemo(
    () => computeFacetCounts(cadenceFacetSource, (report) => report.cadence),
    [cadenceFacetSource],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter(
        (report) =>
          (statusFilters.length === 0 ||
            statusFilters.includes(report.status)) &&
          (cadenceFilters.length === 0 ||
            cadenceFilters.includes(report.cadence)),
      ),
    [queryFiltered, statusFilters, cadenceFilters],
  )

  const isFiltered =
    query.trim().length > 0 ||
    statusFilters.length > 0 ||
    cadenceFilters.length > 0

  function resetFilters() {
    setQuery("")
    setStatusFilters([])
    setCadenceFilters([])
  }

  const counts = useMemo(() => {
    return {
      total: reports.length,
      ready: reports.filter((r) => r.status === "ready").length,
      scheduled: reports.filter((r) => r.status === "scheduled").length,
    }
  }, [reports])

  function updateReports(next: Report[]) {
    setReports(next)
    persistReports(next)
  }

  function onAddReport(event: FormEvent) {
    event.preventDefault()
    if (!title.trim()) {
      toast.error("Judul laporan wajib diisi")
      return
    }

    const report: Report = {
      id: crypto.randomUUID(),
      title: title.trim(),
      owner: owner.trim() || "Unassigned",
      cadence,
      status,
      updatedAt: businessDate(new Date()),
    }

    updateReports([report, ...reports])
    setTitle("")
    setOwner("")
    setCadence("weekly")
    setStatus("draft")
    setSheetOpen(false)
    toast.success("Report created")
  }

  function onDelete(id: string) {
    updateReports(reports.filter((report) => report.id !== id))
    toast.success("Report removed")
  }

  function onBulkDelete(ids: string[]) {
    const idSet = new Set(ids)
    const removed = ids.length
    updateReports(reports.filter((report) => !idSet.has(report.id)))
    toast.success(`Removed ${removed} report${removed > 1 ? "s" : ""}`)
  }

  const rowActions = useLatestHandlers({ onDelete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Report>(),
        columnHelper.accessor("title", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Report" />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.title}</span>
          ),
          enableHiding: false,
        }),
        columnHelper.accessor("owner", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemilik" />
          ),
          cell: ({ row }) => row.original.owner,
        }),
        columnHelper.accessor("cadence", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Cadence" />
          ),
          cell: ({ row }) => (
            <Badge variant="outline" className="px-1.5 text-muted-foreground">
              {cadenceLabel(row.original.cadence)}
            </Badge>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <Badge variant="outline" className="px-1.5 text-muted-foreground">
              {row.original.status === "ready" ? (
                <CircleCheckIcon className="fill-green-500 dark:fill-green-400" />
              ) : (
                <LoaderIcon />
              )}
              {statusLabel(row.original.status)}
            </Badge>
          ),
        }),
        columnHelper.accessor("updatedAt", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Diperbarui" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.updatedAt}
            </span>
          ),
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                  size="icon"
                >
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-32">
                <DropdownMenuItem
                  onClick={() => toast.message(`Opening ${row.original.title}`)}
                >
                  Open
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions.onDelete(row.original.id)}
                >
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [reports, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Reports</h2>
          <p className="text-sm text-muted-foreground">
            Schedule and track offline reports. Data is stored in localStorage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{counts.total} total</Badge>
          <Badge>{counts.ready} ready</Badge>
          <Badge variant="outline">{counts.scheduled} scheduled</Badge>
        </div>
      </div>

      <ResourceDataTable
        data={filtered}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Cari judul atau pemilik"
        batchEntityName="report"
        onBatchDelete={onBulkDelete}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title="Status"
              options={REPORT_STATUSES}
              value={statusFilters}
              onValueChange={setStatusFilters}
              facets={statusFacets}
            />
            <DataTableFacetedFilter
              title="Cadence"
              options={REPORT_CADENCES}
              value={cadenceFilters}
              onValueChange={setCadenceFilters}
              facets={cadenceFacets}
            />
            {isFiltered ? (
              <DataTableToolbarReset onReset={resetFilters} />
            ) : null}
          </div>
        }
        addLabel="Add Report"
        onAddClick={() => setSheetOpen(true)}
      />

      <CreateSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="Laporan baru"
        description="Tentukan laporan dan seberapa sering dijalankan."
        footer={
          <CreateSheetSubmit form="create-report-form">
            <PlusIcon />
            Create report
          </CreateSheetSubmit>
        }
      >
        <form
          id="create-report-form"
          className="grid gap-4"
          onSubmit={onAddReport}
        >
          <div className="grid gap-2">
            <Label htmlFor="report-title">Judul</Label>
            <Input
              id="report-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Weekly sync health"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="report-owner">Pemilik</Label>
            <Input
              id="report-owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Nama pemilik"
            />
          </div>
          <div className="grid gap-2">
            <Label>Cadence</Label>
            <Select
              value={cadence}
              onValueChange={(value) => setCadence(value as ReportCadence)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Cadence" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="once">Once</SelectItem>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as ReportStatus)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Draf</SelectItem>
                <SelectItem value="scheduled">Scheduled</SelectItem>
                <SelectItem value="ready">Ready</SelectItem>
                <SelectItem value="failed">Failed</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </form>
      </CreateSheet>
    </div>
  )
}
