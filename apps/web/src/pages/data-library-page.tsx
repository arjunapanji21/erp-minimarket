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

const LIBRARY_KEY = "starter.data-library"

type DatasetKind = "table" | "shape" | "export" | "snapshot"
type DatasetStatus = "ready" | "syncing" | "stale" | "error"

type Dataset = {
  id: string
  name: string
  source: string
  kind: DatasetKind
  status: DatasetStatus
  rows: number
  updatedAt: string
}

const SEED_DATASETS: Dataset[] = [
  {
    id: "1",
    name: "documents",
    source: "Electric / Postgres",
    kind: "shape",
    status: "ready",
    rows: 128,
    updatedAt: "2026-10-18",
  },
  {
    id: "2",
    name: "projects_local",
    source: "localStorage",
    kind: "table",
    status: "ready",
    rows: 4,
    updatedAt: "2026-10-17",
  },
  {
    id: "3",
    name: "team_roster",
    source: "localStorage",
    kind: "table",
    status: "ready",
    rows: 4,
    updatedAt: "2026-10-17",
  },
  {
    id: "4",
    name: "visitors_7d",
    source: "Analytics export",
    kind: "export",
    status: "stale",
    rows: 2140,
    updatedAt: "2026-10-12",
  },
  {
    id: "5",
    name: "sqlite_backup",
    source: "sql.js",
    kind: "snapshot",
    status: "syncing",
    rows: 980,
    updatedAt: "2026-10-19",
  },
]

function loadDatasets(): Dataset[] {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY)
    if (!raw) return SEED_DATASETS
    const parsed = JSON.parse(raw) as Dataset[]
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : SEED_DATASETS
  } catch {
    return SEED_DATASETS
  }
}

function persistDatasets(datasets: Dataset[]) {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(datasets))
}

function kindLabel(kind: DatasetKind) {
  switch (kind) {
    case "table":
      return "Table"
    case "shape":
      return "Shape"
    case "export":
      return "Export"
    case "snapshot":
      return "Snapshot"
  }
}

function statusLabel(status: DatasetStatus) {
  switch (status) {
    case "ready":
      return "Ready"
    case "syncing":
      return "Syncing"
    case "stale":
      return "Stale"
    case "error":
      return "Error"
  }
}

const DATASET_KINDS: { label: string; value: DatasetKind }[] = [
  { label: "Table", value: "table" },
  { label: "Shape", value: "shape" },
  { label: "Export", value: "export" },
  { label: "Snapshot", value: "snapshot" },
]

const DATASET_STATUSES: { label: string; value: DatasetStatus }[] = [
  { label: "Ready", value: "ready" },
  { label: "Syncing", value: "syncing" },
  { label: "Stale", value: "stale" },
  { label: "Error", value: "error" },
]

const columnHelper = createResourceColumnHelper<Dataset>()

export function DataLibraryPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [query, setQuery] = useState("")
  const [kindFilters, setKindFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [name, setName] = useState("")
  const [source, setSource] = useState("")
  const [kind, setKind] = useState<DatasetKind>("table")
  const [status, setStatus] = useState<DatasetStatus>("ready")
  const [rows, setRows] = useState("0")

  useEffect(() => {
    setDatasets(loadDatasets())
  }, [])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return datasets
    return datasets.filter(
      (dataset) =>
        dataset.name.toLowerCase().includes(q) ||
        dataset.source.toLowerCase().includes(q),
    )
  }, [datasets, query])

  const kindFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (dataset) =>
          statusFilters.length === 0 ||
          statusFilters.includes(dataset.status),
      ),
    [queryFiltered, statusFilters],
  )

  const statusFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (dataset) =>
          kindFilters.length === 0 || kindFilters.includes(dataset.kind),
      ),
    [queryFiltered, kindFilters],
  )

  const kindFacets = useMemo(
    () => computeFacetCounts(kindFacetSource, (dataset) => dataset.kind),
    [kindFacetSource],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(statusFacetSource, (dataset) => dataset.status),
    [statusFacetSource],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter(
        (dataset) =>
          (kindFilters.length === 0 || kindFilters.includes(dataset.kind)) &&
          (statusFilters.length === 0 ||
            statusFilters.includes(dataset.status)),
      ),
    [queryFiltered, kindFilters, statusFilters],
  )

  const isFiltered =
    query.trim().length > 0 ||
    kindFilters.length > 0 ||
    statusFilters.length > 0

  function resetFilters() {
    setQuery("")
    setKindFilters([])
    setStatusFilters([])
  }

  const counts = useMemo(() => {
    return {
      total: datasets.length,
      ready: datasets.filter((d) => d.status === "ready").length,
      syncing: datasets.filter((d) => d.status === "syncing").length,
    }
  }, [datasets])

  function updateDatasets(next: Dataset[]) {
    setDatasets(next)
    persistDatasets(next)
  }

  function onAddDataset(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      toast.error("Dataset name is required")
      return
    }

    const parsedRows = Number.parseInt(rows, 10)
    const dataset: Dataset = {
      id: crypto.randomUUID(),
      name: name.trim(),
      source: source.trim() || "local",
      kind,
      status,
      rows: Number.isFinite(parsedRows) && parsedRows >= 0 ? parsedRows : 0,
      updatedAt: businessDate(new Date()),
    }

    updateDatasets([dataset, ...datasets])
    setName("")
    setSource("")
    setKind("table")
    setStatus("ready")
    setRows("0")
    setSheetOpen(false)
    toast.success("Dataset added")
  }

  function onDelete(id: string) {
    updateDatasets(datasets.filter((dataset) => dataset.id !== id))
    toast.success("Dataset removed")
  }

  function onBulkDelete(ids: string[]) {
    const idSet = new Set(ids)
    const removed = ids.length
    updateDatasets(datasets.filter((dataset) => !idSet.has(dataset.id)))
    toast.success(`Removed ${removed} dataset${removed > 1 ? "s" : ""}`)
  }

  const rowActions = useLatestHandlers({ onDelete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Dataset>(),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Dataset" />
          ),
          cell: ({ row }) => (
            <div>
              <div className="font-medium">{row.original.name}</div>
              <div className="text-xs text-muted-foreground">
                {row.original.source}
              </div>
            </div>
          ),
          enableHiding: false,
        }),
        columnHelper.accessor("kind", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kind" />
          ),
          cell: ({ row }) => (
            <Badge variant="outline" className="px-1.5 text-muted-foreground">
              {kindLabel(row.original.kind)}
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
        columnHelper.accessor("rows", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Rows" align="right" />
          ),
          cell: ({ row }) => (
            <div className="text-right tabular-nums">
              {row.original.rows.toLocaleString()}
            </div>
          ),
        }),
        columnHelper.accessor("updatedAt", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Updated" />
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
                  <span className="sr-only">Open menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-32">
                <DropdownMenuItem
                  onClick={() => toast.message(`Opening ${row.original.name}`)}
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
    [datasets, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Data Library</h2>
          <p className="text-sm text-muted-foreground">
            Catalog local tables, Electric shapes, and offline exports. Stored
            in localStorage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{counts.total} datasets</Badge>
          <Badge>{counts.ready} ready</Badge>
          <Badge variant="outline">{counts.syncing} syncing</Badge>
        </div>
      </div>

      <ResourceDataTable
        data={filtered}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Search name or source"
        batchEntityName="dataset"
        onBatchDelete={onBulkDelete}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title="Kind"
              options={DATASET_KINDS}
              value={kindFilters}
              onValueChange={setKindFilters}
              facets={kindFacets}
            />
            <DataTableFacetedFilter
              title="Status"
              options={DATASET_STATUSES}
              value={statusFilters}
              onValueChange={setStatusFilters}
              facets={statusFacets}
            />
            {isFiltered ? (
              <DataTableToolbarReset onReset={resetFilters} />
            ) : null}
          </div>
        }
        addLabel="Add Dataset"
        onAddClick={() => setSheetOpen(true)}
      />

      <CreateSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        title="Register dataset"
        description="Track a table, shape, export, or snapshot in the library."
        footer={
          <CreateSheetSubmit form="create-dataset-form">
            <PlusIcon />
            Add dataset
          </CreateSheetSubmit>
        }
      >
        <form
          id="create-dataset-form"
          className="grid gap-4"
          onSubmit={onAddDataset}
        >
          <div className="grid gap-2">
            <Label htmlFor="dataset-name">Name</Label>
            <Input
              id="dataset-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. documents"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="dataset-source">Source</Label>
            <Input
              id="dataset-source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="e.g. Electric / Postgres"
            />
          </div>
          <div className="grid gap-2">
            <Label>Kind</Label>
            <Select
              value={kind}
              onValueChange={(value) => setKind(value as DatasetKind)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Kind" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="table">Table</SelectItem>
                <SelectItem value="shape">Shape</SelectItem>
                <SelectItem value="export">Export</SelectItem>
                <SelectItem value="snapshot">Snapshot</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as DatasetStatus)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ready">Ready</SelectItem>
                <SelectItem value="syncing">Syncing</SelectItem>
                <SelectItem value="stale">Stale</SelectItem>
                <SelectItem value="error">Error</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="dataset-rows">Rows</Label>
            <Input
              id="dataset-rows"
              type="number"
              min={0}
              value={rows}
              onChange={(e) => setRows(e.target.value)}
              placeholder="0"
            />
          </div>
        </form>
      </CreateSheet>
    </div>
  )
}
