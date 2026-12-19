"use client"

import * as React from "react"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core"
import { restrictToVerticalAxis } from "@dnd-kit/modifiers"
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  FlexRender,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnVisibilityState,
  type Row,
  type RowData,
  type SortingState,
} from "@tanstack/react-table"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsUpDownIcon,
  GripVerticalIcon,
  SlidersHorizontalIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react"
import {
  column_getCanSort,
  column_getIsSorted,
  column_getToggleSortingHandler,
} from "@tanstack/react-table/static-functions"
import type { CellData, Column, TableFeatures } from "@tanstack/react-table"
import { cn } from "@/lib/utils"
import { useLanguage } from "@/lib/i18n"
import type { ListDateFilterConfig } from "@/lib/list-date-filter"
import { ListDateFilterPicker } from "@/components/list-date-filter-picker"
import { useListDateFilter } from "@/lib/use-list-date-filter"
import { columnLabelFromId, pageSlice, sortTableRows, type SortableColumnLike } from "@/lib/table-page"
import { Button } from "@starter/ui/button"
import { Checkbox } from "@starter/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { DataTablePagination } from "@/components/data-table-pagination"
import {
  ResourceDataTableBatchBar,
  ResourceDataTableDefaultBatchActions,
  type ResourceDataTableBatchContext,
} from "@/components/resource-data-table-batch-bar"

export const resourceTableFeatures = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
})

export type ResourceTableFeatures = typeof resourceTableFeatures

export function createResourceColumnHelper<TData extends RowData>() {
  return createColumnHelper<ResourceTableFeatures, TData>()
}

export function ResourceDragHandle({ id }: { id: UniqueIdentifier }) {
  const { attributes, listeners } = useSortable({ id })

  return (
    <Button
      {...attributes}
      {...listeners}
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground hover:bg-transparent"
    >
      <GripVerticalIcon className="size-3 text-muted-foreground" />
      <span className="sr-only">Seret untuk mengurutkan</span>
    </Button>
  )
}

const COLUMN_TITLE_ID: Record<string, string> = {
  Name: "Nama", Status: "Status", Actions: "Aksi", Action: "Aksi", Date: "Tanggal",
  Total: "Total", Customer: "Pelanggan", Company: "Perusahaan", Vendor: "Vendor",
  Category: "Kategori", Quantity: "Jumlah", Qty: "Jml", Price: "Harga",
  Amount: "Nominal", Type: "Tipe", Phone: "Telepon", Email: "Email",
  Address: "Alamat", City: "Kota", Notes: "Catatan", Description: "Keterangan",
  Number: "Nomor", "Due Date": "Jatuh Tempo", "Created At": "Dibuat",
  "Updated At": "Diperbarui", Owner: "Pemilik", Reviewer: "Peninjau",
  Header: "Judul", "Section Type": "Tipe Bagian", Target: "Target", Limit: "Batas",
  SKU: "SKU", Stock: "Stok", Unit: "Satuan", Item: "Item", Product: "Produk",
  Payment: "Pembayaran", Method: "Metode", Reference: "Referensi",
}

/**
 * Column titles as rendered by `ResourceColumnHeader`, keyed by column id, so the column chooser
 * ("Tampilan") shows the same human label instead of the technical key.
 */
const ColumnTitleRegistryContext = React.createContext<Map<string, string> | null>(null)

export function ResourceColumnHeader<
  TFeatures extends TableFeatures = ResourceTableFeatures,
  TData extends RowData = RowData,
  TValue extends CellData = CellData,
>({
  column,
  title,
  className,
  align = "left",
}: {
  column: Column<TFeatures, TData, TValue>
  title: string
  className?: string
  align?: "left" | "right"
}) {
  const { lang } = useLanguage()
  if (lang === "id") title = COLUMN_TITLE_ID[title] ?? title
  React.useContext(ColumnTitleRegistryContext)?.set(column.id, title)
  if (!column_getCanSort(column)) {
    return (
      <div
        className={cn(
          align === "right" && "w-full text-right",
          className,
        )}
      >
        {title}
      </div>
    )
  }

  const sorted = column_getIsSorted(column)

  return (
    <div
      className={cn(
        "flex items-center space-x-2",
        align === "right" && "w-full justify-end",
        className,
      )}
    >
      <Button
        variant="ghost"
        size="sm"
        className={cn(
          "h-8 data-[state=open]:bg-accent",
          align === "left" ? "-ms-3" : "-me-3",
        )}
        onClick={column_getToggleSortingHandler(column)}
      >
        <span>{title}</span>
        {sorted === "desc" ? (
          <ArrowDownIcon className="ms-2 size-4" />
        ) : sorted === "asc" ? (
          <ArrowUpIcon className="ms-2 size-4" />
        ) : (
          <ChevronsUpDownIcon className="ms-2 size-4" />
        )}
      </Button>
    </div>
  )
}

/** Header renderer for sortable accessor columns on resource tables. */
export function resourceSortableHeader<
  TData extends RowData,
  TValue extends CellData = CellData,
>(
  title: string,
  options?: { className?: string; align?: "left" | "right" },
) {
  return ({
    column,
  }: {
    column: Column<ResourceTableFeatures, TData, TValue>
  }) => (
    <ResourceColumnHeader
      column={column}
      title={title}
      className={options?.className}
      align={options?.align}
    />
  )
}

/** Leading columns shared by every resource table (selection only; no drag). */
export function resourceBaseColumns<TData extends RowData>() {
  return [resourceSelectColumn<TData>()]
}

export function resourceSelectColumn<TData extends RowData>() {
  const columnHelper = createResourceColumnHelper<TData>()
  return columnHelper.display({
    id: "select",
    header: ({ table }) => (
      <div className="flex items-center justify-center">
        <Checkbox
          checked={
            table.getIsAllPageRowsSelected() ||
            (table.getIsSomePageRowsSelected() && "indeterminate")
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label="Pilih semua"
        />
      </div>
    ),
    cell: ({ row }) => (
      <div className="flex items-center justify-center">
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label="Pilih baris"
        />
      </div>
    ),
    enableSorting: false,
    enableHiding: false,
  })
}

export function resourceDragColumn<
  TData extends RowData & { id: UniqueIdentifier },
>() {
  const columnHelper = createResourceColumnHelper<TData>()
  return columnHelper.display({
    id: "drag",
    header: () => null,
    cell: ({ row }) => <ResourceDragHandle id={row.original.id} />,
    enableSorting: false,
    enableHiding: false,
  })
}

function StaticRow<TData extends RowData>({
  row,
}: {
  row: Row<ResourceTableFeatures, TData>
}) {
  return (
    <TableRow data-state={row.getIsSelected() && "selected"}>
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          <FlexRender cell={cell} />
        </TableCell>
      ))}
    </TableRow>
  )
}

function DraggableRow<TData extends RowData & { id: UniqueIdentifier }>({
  row,
}: {
  row: Row<ResourceTableFeatures, TData>
}) {
  const { transform, transition, setNodeRef, isDragging } = useSortable({
    id: row.original.id,
  })

  return (
    <TableRow
      data-state={row.getIsSelected() && "selected"}
      data-dragging={isDragging}
      ref={setNodeRef}
      className="relative z-0 data-[dragging=true]:z-10 data-[dragging=true]:opacity-80"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition,
      }}
    >
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          <FlexRender cell={cell} />
        </TableCell>
      ))}
    </TableRow>
  )
}

export function ResourceDataTable<
  TData extends RowData & { id: UniqueIdentifier },
>({
  data,
  columns,
  onDataChange,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Search…",
  filterSlot,
  addLabel = "Add",
  onAddClick,
  showToolbarAddButton = true,
  enableDrag = false,
  columnsMenuLabel = "View",
  getRowId = (row) => String(row.id),
  batchEntityName = "baris",
  onBatchDelete,
  renderBatchActions,
  initialPageSize = 10,
  pageSizes,
  /** Parent sudah memotong `data` ke 1 halaman; total baris untuk UI pagination. */
  manualPagination: manualPaginationProp = false,
  paginateClientSide = false,
  rowCount,
  pagination: controlledPagination,
  onPaginationChange: controlledOnPaginationChange,
  sorting: controlledSorting,
  onSortingChange: controlledOnSortingChange,
  dateFilter,
}: {
  data: TData[]
  columns: ColumnDef<ResourceTableFeatures, TData, unknown>[]
  onDataChange?: (data: TData[]) => void
  searchValue?: string
  onSearchChange?: (value: string) => void
  searchPlaceholder?: string
  filterSlot?: React.ReactNode
  addLabel?: string
  onAddClick?: () => void
  showToolbarAddButton?: boolean
  enableDrag?: boolean
  columnsMenuLabel?: string
  getRowId?: (row: TData) => string
  batchEntityName?: string
  onBatchDelete?: (ids: string[]) => void
  renderBatchActions?: (
    context: ResourceDataTableBatchContext<TData>,
  ) => React.ReactNode
  /** Baris per halaman awal (katalog besar: 25–50). */
  initialPageSize?: number
  pageSizes?: number[]
  manualPagination?: boolean
  /**
   * `data` is the FULL (filtered) list: the table sorts all of it, then slices the current page.
   * Only the page reaches the table model (large-catalog performance), and sorting is never
   * page-local. Prefer this over `manualPagination` + `pageSlice` for client-side data.
   */
  paginateClientSide?: boolean
  rowCount?: number
  pagination?: { pageIndex: number; pageSize: number }
  onPaginationChange?: React.Dispatch<
    React.SetStateAction<{ pageIndex: number; pageSize: number }>
  >
  /**
   * Controlled sorting. With `manualPagination` the parent must sort the FULL list before slicing
   * (see `sortTableRows`); without these props sorting is disabled there, because sorting one
   * pre-sliced page would mislead.
   */
  sorting?: SortingState
  onSortingChange?: React.Dispatch<React.SetStateAction<SortingState>>
  /**
   * Filter tanggal di toolbar (rentang tersimpan di URL `?from=&to=`). Hanya menyaring `data`
   * penuh (client-side); abaikan untuk `manualPagination` murni karena `data` sudah sepotong.
   */
  dateFilter?: ListDateFilterConfig<TData>
}) {
  const [rowSelection, setRowSelection] = React.useState({})
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>({})
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  )
  const [uncontrolledSorting, setUncontrolledSorting] =
    React.useState<SortingState>([])
  const sorting = controlledSorting ?? uncontrolledSorting
  const setSorting = controlledOnSortingChange ?? setUncontrolledSorting
  const manualPagination = manualPaginationProp || paginateClientSide
  const sortingEnabled =
    !manualPagination || paginateClientSide || !!controlledOnSortingChange
  const columnTitles = React.useMemo(() => new Map<string, string>(), [])
  const [uncontrolledPagination, setUncontrolledPagination] = React.useState({
    pageIndex: 0,
    pageSize: Math.max(5, Math.min(initialPageSize, 200)),
  })
  const pagination = controlledPagination ?? uncontrolledPagination
  const setPagination = controlledOnPaginationChange ?? setUncontrolledPagination
  const sortableId = React.useId()
  const sensors = useSensors(
    useSensor(MouseSensor, {}),
    useSensor(TouchSensor, {}),
    useSensor(KeyboardSensor, {}),
  )

  const { lang } = useLanguage()
  const dateFilterEnabled = !manualPaginationProp || paginateClientSide
  const dateState = useListDateFilter(dateFilter, data, dateFilterEnabled)
  const fullData = dateState.rows
  const sortedFullData = React.useMemo(
    () =>
      paginateClientSide
        ? sortTableRows(
            fullData,
            sorting,
            columns as unknown as readonly SortableColumnLike[],
          )
        : fullData,
    [paginateClientSide, fullData, sorting, columns],
  )
  const tableData = React.useMemo(
    () =>
      paginateClientSide ? pageSlice(sortedFullData, pagination) : fullData,
    [paginateClientSide, sortedFullData, pagination, fullData],
  )
  const dataIds = React.useMemo<UniqueIdentifier[]>(
    () => tableData.map((row) => row.id),
    [tableData],
  )

  const totalRows = paginateClientSide
    ? fullData.length
    : manualPagination
      ? (rowCount ?? fullData.length)
      : fullData.length

  // Filter/cari berubah → kembali ke halaman 1 (hindari halaman kosong).
  React.useEffect(() => {
    setPagination((prev) =>
      prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 },
    )
  }, [searchValue, totalRows, setPagination])

  // Sort berubah → kembali ke halaman 1 (urutan berlaku untuk seluruh data).
  React.useEffect(() => {
    setPagination((prev) =>
      prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 },
    )
  }, [sorting, setPagination])

  const table = useTable({
    features: resourceTableFeatures,
    data: tableData,
    columns,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      columnFilters,
      pagination,
    },
    getRowId,
    enableRowSelection: true,
    manualPagination,
    manualSorting: manualPagination,
    enableSorting: sortingEnabled,
    rowCount: manualPagination ? totalRows : undefined,
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
  })

  function handleDragEnd(event: DragEndEvent) {
    if (!enableDrag) return
    const { active, over } = event
    if (!onDataChange || !active || !over || active.id === over.id) return
    const oldIndex = dataIds.indexOf(active.id)
    const newIndex = dataIds.indexOf(over.id)
    onDataChange(arrayMove(tableData, oldIndex, newIndex))
  }

  const batchContext = React.useMemo(
    (): ResourceDataTableBatchContext<TData> => ({
      table,
      selectedRows: table.getFilteredSelectedRowModel().rows,
      clearSelection: () => table.resetRowSelection(),
    }),
    [table, rowSelection],
  )

  function columnLabel(column: { id: string; columnDef: { header?: unknown } }) {
    const rendered = columnTitles.get(column.id)
    if (rendered) return rendered
    const header = column.columnDef.header
    if (typeof header === "string" && header.trim()) {
      return lang === "id" ? (COLUMN_TITLE_ID[header] ?? header) : header
    }
    return columnLabelFromId(column.id, lang === "id" ? "id" : "en")
  }

  return (
    <ColumnTitleRegistryContext.Provider value={columnTitles}>
    <div className="flex w-full flex-col justify-start gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {onSearchChange ? (
            <div className="relative w-full sm:max-w-xs">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="h-8 pl-8"
                value={searchValue ?? ""}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={lang === "id" && searchPlaceholder === "Search…" ? "Cari…" : searchPlaceholder}
              />
            </div>
          ) : null}
          {dateState.active && dateFilter && dateState.selection ? (
            <ListDateFilterPicker
              config={dateFilter}
              selection={dateState.selection}
              onChange={dateState.setSelection}
              shown={fullData.length}
              total={data.length}
            />
          ) : null}
          {filterSlot}
        </div>
        <div className="flex items-center gap-2">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="ms-auto h-8">
                <SlidersHorizontalIcon data-icon="inline-start" />
                {lang === "id" && columnsMenuLabel === "View" ? "Tampilan" : columnsMenuLabel}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[150px]">
              <DropdownMenuLabel>{lang === "id" ? "Tampilkan kolom" : "Toggle columns"}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {table
                .getAllColumns()
                .filter(
                  (column) =>
                    typeof column.accessorFn !== "undefined" &&
                    column.getCanHide(),
                )
                .map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    checked={column.getIsVisible()}
                    onCheckedChange={(value) =>
                      column.toggleVisibility(!!value)
                    }
                  >
                    {columnLabel(column)}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {onAddClick && showToolbarAddButton ? (
            <Button variant="outline" size="sm" onClick={onAddClick}>
              <PlusIcon data-icon="inline-start" />
              <span className="hidden lg:inline">{lang === "id" && addLabel === "Add" ? "Tambah" : addLabel}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="relative flex flex-col gap-4 overflow-auto">
        <div className="overflow-hidden rounded-lg border">
          {enableDrag ? (
            <DndContext
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
              sensors={sensors}
              id={sortableId}
            >
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-muted">
                  {table.getHeaderGroups().map((headerGroup) => (
                    <TableRow key={headerGroup.id}>
                      {headerGroup.headers.map((header) => (
                        <TableHead key={header.id} colSpan={header.colSpan}>
                          {header.isPlaceholder ? null : (
                            <FlexRender header={header} />
                          )}
                        </TableHead>
                      ))}
                    </TableRow>
                  ))}
                </TableHeader>
                <TableBody className="**:data-[slot=table-cell]:first:w-8">
                  {table.getRowModel().rows?.length ? (
                    <SortableContext
                      items={dataIds}
                      strategy={verticalListSortingStrategy}
                    >
                      {table.getRowModel().rows.map((row) => (
                        <DraggableRow key={row.id} row={row} />
                      ))}
                    </SortableContext>
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={columns.length}
                        className="h-24 text-center"
                      >
                        Tidak ada hasil.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </DndContext>
          ) : (
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-muted">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <TableHead key={header.id} colSpan={header.colSpan}>
                        {header.isPlaceholder ? null : (
                          <FlexRender header={header} />
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows?.length ? (
                  table.getRowModel().rows.map((row) => (
                    <StaticRow key={row.id} row={row} />
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={columns.length}
                      className="h-24 text-center"
                    >
                      Tidak ada hasil.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </div>

        <DataTablePagination
          table={table}
          className="px-1"
          pageSizes={pageSizes}
        />
      </div>

      <ResourceDataTableBatchBar table={table} entityName={batchEntityName}>
        {renderBatchActions?.(batchContext) ?? (
          <ResourceDataTableDefaultBatchActions
            context={batchContext}
            entityName={batchEntityName}
            onBatchDelete={onBatchDelete}
            getRowId={getRowId}
          />
        )}
      </ResourceDataTableBatchBar>
    </div>
    </ColumnTitleRegistryContext.Provider>
  )
}
