"use client"

import { formatTanggal } from "@/lib/format-date"
import { useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import {
  filterInventoryByQuery,
  type InventorySearchIndex,
} from "@/lib/inventory-search-index"
import { printHtmlBody } from "@/lib/browser-print"
import { ItemBarcodeLabelDialog } from "@/components/item-barcode-labels/item-barcode-label-dialog"
import {
  buildLabelLineFromItem,
  type ItemBarcodeLabelLine,
} from "@/lib/item-barcode-label"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { ConfirmDialog } from "@/components/confirm-dialog"
import {
  AlertTriangleIcon,
  ArchiveIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  FileUpIcon,
  GlobeIcon,
  ImagePlusIcon,
  PackageIcon,
  PackageXIcon,
  PlusIcon,
  PrinterIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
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
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { Badge } from "@starter/ui/badge"
import { Skeleton } from "@starter/ui/skeleton"
import { TableSkeleton } from "@/components/loading-skeletons"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Switch } from "@starter/ui/switch"
import { Textarea } from "@starter/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  adjustInventoryQuantity,
  applyInventoryImport,
  categoryLabel,
  createInventoryItem,
  deriveInventoryStatus,
  formatStockWithConversions,
  INVENTORY_CSV_HEADERS,
  INVENTORY_STATUSES,
  buildPersediaanReportRows,
  inventoryCsvTemplateText,
  inventoryToCsvRows,
  normalizeConversions,
  parseLegacyCatalogCsv,
  parseInventoryCsv,
  persistInventory,
  persediaanReportToCsvRows,
  PERSEDIAAN_REPORT_HEADERS,
  primaryImage,
  processImageFile,
  statusLabel,
  summarizePersediaanReport,
  type InventoryCategory,
  type InventoryImportMode,
  type InventoryItem,
  type InventoryStatus,
  type InventoryUnitConversion,
} from "@/lib/inventory-store"
import { formatMoney } from "@/lib/currency-settings"
import { UnitCombobox } from "@/components/unit-combobox"
import { recordAudit } from "@/lib/audit-store"
import { recordStockAdjustmentEntries, recordStockAdjustments } from "@/lib/movement-store"
import { flushFifoJournals, queueFifoJournal } from "@/lib/fifo-cost-client"
import { belowAverageCostWarning } from "@/lib/price-cost-guard"
import { quantityAdjustmentLines } from "@/lib/stock-adjustment"
import { pushNotification } from "@/lib/notifications-inbox"
import { normalizeUnitCode, unitLabel } from "@/lib/unit-master-store"
import {
  CATEGORY_MASTER_EVENT,
  categorySelectOptions,
  ensureCategoryExists,
  findProductCategory,
  groupForCategory,
  listActiveGroups,
} from "@/lib/category-master-store"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import {
  downloadCsv,
  loadValuationStore,
  persistValuationCostPatch,
  unitCostFor,
} from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"
import { validateInventoryCodesUnique } from "@/lib/inventory-quick-add"
import { blankAs } from "@/lib/form-defaults"
import { SearchableSelect } from "@/components/searchable-select"
import { RowDetailButton } from "@/components/row-detail-button"
import { limitSortableColumns, sortingToParam, type SortableColumnLike, type TableSortEntry } from "@/lib/table-page"
import {
  CATALOG_SORT_FIELDS,
  fetchCatalogPageRemote,
  fetchRemoteStockStats,
  findCatalogCodeHolders,
  loadFullCatalogRemote,
  resetRemoteCatalogWorkingSet,
  usesRemoteCatalog,
  type CatalogPage,
} from "@/lib/inventory-remote"

const columnHelper = createResourceColumnHelper<InventoryItem>()

const STOCK_FILTERS = [
  { label: "Menipis / habis", value: "attention" },
  { label: "Aman", value: "healthy" },
]

function StatusBadge({ status }: { status: InventoryStatus }) {
  if (status === "low_stock") {
    return (
      <Badge variant="destructive" className="gap-1 px-1.5">
        <AlertTriangleIcon className="size-3.5" />
        {statusLabel(status)}
      </Badge>
    )
  }
  if (status === "out_of_stock") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <PackageXIcon className="size-3.5" />
        {statusLabel(status)}
      </Badge>
    )
  }
  if (status === "archived") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <ArchiveIcon className="size-3.5" />
        {statusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
      <CheckCircle2Icon className="size-3.5 text-primary" />
      {statusLabel(status)}
    </Badge>
  )
}

function itemInitials(name: string) {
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

function ItemThumbnail({
  item,
  className,
}: {
  item: InventoryItem
  className?: string
}) {
  const src = primaryImage(item)
  if (src) {
    return (
      <img
        src={src}
        alt={item.name}
        className={cn("size-10 shrink-0 rounded-lg object-cover", className)}
        loading="lazy"
      />
    )
  }
  return (
    <div
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-medium text-primary",
        className,
      )}
      aria-hidden
    >
      {itemInitials(item.name)}
    </div>
  )
}

type ConversionFormRow = {
  unit: string
  factorToBase: string
  sellPrice: string
  barcode: string
}

type ItemFormState = {
  name: string
  sku: string
  groupId: string
  category: InventoryCategory
  categoryCustom: string
  quantity: string
  sellPrice: string
  unit: string
  conversions: ConversionFormRow[]
  lowStockThreshold: string
  status: InventoryStatus
  images: string[]
  showOnPublic: boolean
  barcode: string
  brand: string
  description: string
  hpp: string
}

function defaultFormGroupId(): string {
  return listActiveGroups()[0]?.id ?? "grp-umum"
}

/** Used when the create form leaves "Batas stok menipis" blank. */
const DEFAULT_LOW_STOCK_THRESHOLD = "5"

const EMPTY_FORM: ItemFormState = {
  name: "",
  sku: "",
  groupId: "grp-umum",
  category: "supplies",
  categoryCustom: "",
  quantity: "",
  sellPrice: "",
  unit: "pcs",
  conversions: [],
  lowStockThreshold: "",
  status: "in_stock",
  images: [],
  showOnPublic: false,
  barcode: "",
  brand: "",
  description: "",
  hpp: "",
}

function conversionsFromItem(item: InventoryItem): ConversionFormRow[] {
  return item.conversions.map((c) => ({
    unit: c.unit,
    factorToBase: String(c.factorToBase),
    sellPrice:
      c.sellPrice != null && c.sellPrice > 0
        ? formatNominalDisplay(c.sellPrice)
        : "",
    barcode: c.barcode ?? "",
  }))
}

function parseConversionsForm(
  rows: ConversionFormRow[],
  baseUnit: string,
): InventoryUnitConversion[] {
  return normalizeConversions(
    rows.map((row) => {
      const price =
        row.sellPrice.trim() === ""
          ? undefined
          : parseNominalInput(row.sellPrice)
      return {
        unit: row.unit,
        factorToBase: Number(row.factorToBase),
        sellPrice:
          price != null && Number.isFinite(price) && price > 0
            ? price
            : undefined,
        barcode: row.barcode.trim() || undefined,
      }
    }),
    baseUnit,
  )
}

function resolveFormCategory(form: ItemFormState): string {
  if (form.category === "__custom__") {
    const raw = form.categoryCustom.trim() || "supplies"
    return ensureCategoryExists(raw, form.groupId)
  }
  return ensureCategoryExists(form.category, form.groupId)
}

const EMPTY_SEARCH_INDEX: InventorySearchIndex = { items: [], hay: [] }
const EMPTY_ITEMS: InventoryItem[] = []
const INDEX_BUILD_CHUNK = 500

export function InventoryPage() {
  const tx = useTx()
  const remote = usesRemoteCatalog()
  const { items: snapItems, ready: snapReady } = useDeferredInventorySnapshot()
  const [query, setQuery] = useState("")
  const [categoryFilters, setCategoryFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [stockFilters, setStockFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  // Browser server-only: daftar, total, dan facet datang per halaman dari master (tanpa hydrate 30k item).
  const [remotePage, setRemotePage] = useState<CatalogPage | null>(null)
  const [remoteError, setRemoteError] = useState(false)
  // Server-paged sort: the master sorts the whole filtered catalog before paging (#253 B2 follow-up).
  // An older master ignores `sort` (no echo) → sorting is switched off instead of sorting one page.
  const [remoteSorting, setRemoteSorting] = useState<TableSortEntry[]>([])
  const [remoteSortSupported, setRemoteSortSupported] = useState(true)
  const remoteSortParam = remote ? sortingToParam(remoteSorting, CATALOG_SORT_FIELDS) : undefined
  const [remoteStats, setRemoteStats] = useState<{ total: number; low: number; out: number } | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const items = remote ? (remotePage?.items ?? EMPTY_ITEMS) : snapItems
  const inventoryReady = remote ? remotePage !== null : snapReady

  const firstSnapshot = useRef(true)
  useEffect(() => {
    if (!remote) return
    if (firstSnapshot.current) {
      firstSnapshot.current = false
      return
    }
    // Perubahan lokal (simpan/hapus) baru tiba di master sesaat kemudian; muat ulang setelah jeda.
    const timer = setTimeout(() => setRefreshTick((n) => n + 1), 800)
    return () => clearTimeout(timer)
  }, [remote, snapItems])

  useEffect(() => {
    if (remote) setPagination((prev) => (prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 }))
  }, [remote, query, categoryFilters, statusFilters, stockFilters])

  useEffect(() => {
    if (!remote) return
    let cancelled = false
    const timer = setTimeout(
      () => {
        void fetchCatalogPageRemote({
          q: query,
          categories: categoryFilters,
          statuses: statusFilters,
          stocks: stockFilters,
          offset: pagination.pageIndex * pagination.pageSize,
          limit: pagination.pageSize,
          sort: remoteSortParam,
        }).then((page) => {
          if (cancelled) return
          if (page) {
            setRemotePage(page)
            setRemoteError(false)
            if (remoteSortParam && page.sort === null) {
              setRemoteSortSupported(false)
              setRemoteSorting([])
              toast.message("PC master belum mendukung urut kolom. Perbarui aplikasi di PC master untuk memakainya.")
            }
          } else setRemoteError(true)
        })
      },
      query.trim() ? 250 : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remote, query, categoryFilters, statusFilters, stockFilters, pagination.pageIndex, pagination.pageSize, refreshTick, remoteSortParam])

  useEffect(() => {
    if (!remote) return
    void fetchRemoteStockStats({ merge: false }).then((stats) => {
      if (stats) setRemoteStats({ total: stats.total, low: stats.low, out: stats.out })
    })
  }, [remote, refreshTick])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ItemFormState>(EMPTY_FORM)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [adjustItem, setAdjustItem] = useState<InventoryItem | null>(null)
  const [adjustDelta, setAdjustDelta] = useState("")
  const [imageUrlDraft, setImageUrlDraft] = useState("")
  const [detailItem, setDetailItem] = useState<InventoryItem | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState<InventoryImportMode>("update")
  const [importBusy, setImportBusy] = useState(false)
  const [importPreview, setImportPreview] = useState<{
    fileName: string
    draftCount: number
    parseErrors: Array<{ line: number; message: string }>
    legacyFormat?: boolean
  } | null>(null)
  const [importFileText, setImportFileText] = useState<string | null>(null)
  const [labelDialogOpen, setLabelDialogOpen] = useState(false)
  const [labelLines, setLabelLines] = useState<ItemBarcodeLabelLine[]>([])

  function openLabelPrint(item: InventoryItem, copies = 1) {
    const line = buildLabelLineFromItem(item, { copies })
    if (!line) {
      toast.error(
        tx(
          "Item has no barcode or SKU to print",
          "Item belum punya barcode/SKU untuk dicetak",
        ),
      )
      return
    }
    setLabelLines([line])
    setLabelDialogOpen(true)
  }

  // Katalog 10k+: defer query + indeks haystack berchunk (hanya saat items ready).
  const deferredQuery = useDeferredValue(query)
  const [searchIndex, setSearchIndex] =
    useState<InventorySearchIndex>(EMPTY_SEARCH_INDEX)
  const [indexReady, setIndexReady] = useState(false)

  useEffect(() => {
    if (remote || !inventoryReady) {
      // First load only — keep previous index while deferred reload runs (SWR).
      return
    }
    let cancelled = false
    const yieldToMain = () =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0)
      })
    void (async () => {
      const hay = new Array<string>(items.length)
      for (let i = 0; i < items.length; i++) {
        if (cancelled) return
        const item = items[i]!
        const parts = [
          item.name,
          item.sku,
          item.barcode ?? "",
          item.brand ?? "",
          categoryLabel(item.category),
          ...(item.extraBarcodes ?? []),
        ]
        for (const conversion of item.conversions) {
          if (conversion.barcode) parts.push(conversion.barcode)
        }
        hay[i] = parts.join("\u0001").toLowerCase()
        if ((i + 1) % INDEX_BUILD_CHUNK === 0) await yieldToMain()
      }
      if (cancelled) return
      setSearchIndex({ items, hay })
      setIndexReady(true)
    })()
    return () => {
      cancelled = true
    }
  }, [remote, inventoryReady, items])

  const catalogUiReady = remote ? inventoryReady : inventoryReady && indexReady
  const queryFiltered = useMemo(
    () =>
      remote
        ? items
        : catalogUiReady
          ? filterInventoryByQuery(searchIndex, deferredQuery)
          : [],
    [remote, items, searchIndex, deferredQuery, catalogUiReady],
  )

  const [catalogTick, setCatalogTick] = useState(0)
  useEffect(() => {
    const bump = () => setCatalogTick((n) => n + 1)
    window.addEventListener(CATEGORY_MASTER_EVENT, bump)
    return () => window.removeEventListener(CATEGORY_MASTER_EVENT, bump)
  }, [])

  const catalogOptions = useMemo(() => categorySelectOptions(), [catalogTick, items])

  const categoryFilterOptions = useMemo(() => {
    const seen = new Set<string>()
    const opts: { label: string; value: string }[] = []
    for (const group of catalogOptions) {
      for (const cat of group.categories) {
        if (seen.has(cat.value)) continue
        seen.add(cat.value)
        opts.push({
          label: `${group.groupName} · ${cat.label}`,
          value: cat.value,
        })
      }
    }
    const extraKeys = remote
      ? Object.keys(remotePage?.facets.category ?? {})
      : items.map((item) => item.category)
    for (const key of extraKeys) {
      if (!key || seen.has(key)) continue
      seen.add(key)
      opts.push({ label: categoryLabel(key), value: key })
    }
    return opts
  }, [catalogOptions, items, remote, remotePage])

  const categoryFacets = useMemo(
    () =>
      remote
        ? new Map(Object.entries(remotePage?.facets.category ?? {}))
        : computeFacetCounts(queryFiltered, (item) => item.category),
    [remote, remotePage, queryFiltered],
  )

  const statusFacets = useMemo(
    () =>
      remote
        ? new Map(Object.entries(remotePage?.facets.status ?? {}))
        : computeFacetCounts(queryFiltered, (item) => item.status),
    [remote, remotePage, queryFiltered],
  )

  const stockFacets = useMemo(() => {
    if (remote) return new Map(Object.entries(remotePage?.facets.stock ?? {}))
    const map = new Map<string, number>()
    for (const item of queryFiltered) {
      const key =
        item.status === "low_stock" || item.status === "out_of_stock"
          ? "attention"
          : "healthy"
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }, [remote, remotePage, queryFiltered])

  const filtered = useMemo(() => {
    if (
      remote ||
      (categoryFilters.length === 0 &&
        statusFilters.length === 0 &&
        stockFilters.length === 0)
    ) {
      return queryFiltered
    }
    return queryFiltered.filter((item) => {
      if (
        categoryFilters.length > 0 &&
        !categoryFilters.includes(item.category)
      ) {
        return false
      }
      if (statusFilters.length > 0 && !statusFilters.includes(item.status)) {
        return false
      }
      if (stockFilters.length > 0) {
        const attention =
          item.status === "low_stock" || item.status === "out_of_stock"
        const matchesAttention =
          stockFilters.includes("attention") && attention
        const matchesHealthy = stockFilters.includes("healthy") && !attention
        if (!matchesAttention && !matchesHealthy) return false
      }
      return true
    })
  }, [remote, queryFiltered, categoryFilters, statusFilters, stockFilters])


  const isFiltered =
    query.trim().length > 0 ||
    categoryFilters.length > 0 ||
    statusFilters.length > 0 ||
    stockFilters.length > 0

  function resetFilters() {
    setQuery("")
    setCategoryFilters([])
    setStatusFilters([])
    setStockFilters([])
  }

  const counts = useMemo(() => {
    if (remote) return remoteStats ?? { total: remotePage?.total ?? 0, low: 0, out: 0 }
    let low = 0
    let out = 0
    for (const item of items) {
      if (item.status === "low_stock") low += 1
      else if (item.status === "out_of_stock") out += 1
    }
    return { total: items.length, low, out }
  }, [remote, remoteStats, remotePage, items])

  function updateItems(
    next: InventoryItem[],
    dirty?: { dirtyIds?: string[]; deletedIds?: string[] },
  ) {
    if (!persistInventory(next, dirty)) {
      toast.error(
        tx(
          "Storage is full — picture may be too large. Try a smaller image or remove some pictures.",
          "Penyimpanan penuh — gambar mungkin terlalu besar. Coba gambar lebih kecil atau hapus beberapa gambar.",
        ),
      )
      return
    }
    // Server-only: tampilkan perubahan seketika; muat ulang dari master menyusul.
    if (remote) {
      setRemotePage((prev) =>
        prev ? { ...prev, items: next, total: Math.max(0, prev.total + next.length - prev.items.length) } : prev,
      )
    }
  }

  /** Seluruh katalog untuk aksi yang memang butuh semuanya (ekspor/impor/laporan); null bila master tak terjangkau. */
  async function getAllItems(): Promise<InventoryItem[] | null> {
    if (!remote) return items
    const toastId = toast.loading(tx("Loading all items from master…", "Memuat seluruh item dari master…"))
    const all = await loadFullCatalogRemote((done, total) =>
      toast.loading(tx(`Loading ${done}/${total}…`, `Memuat ${done}/${total}…`), { id: toastId }),
    )
    toast.dismiss(toastId)
    if (!all) toast.error(tx("Master is unreachable", "Master tidak terjangkau"))
    return all
  }

  function resetForm() {
    setForm({ ...EMPTY_FORM, groupId: defaultFormGroupId() })
    setEditingId(null)
    setImageUrlDraft("")
  }

  async function onUploadPictures(files: FileList | null) {
    if (!files || files.length === 0) return
    try {
      const dataUrls: string[] = []
      for (const file of Array.from(files)) {
        dataUrls.push(await processImageFile(file))
      }
      setForm((prev) => ({
        ...prev,
        images: [...prev.images, ...dataUrls.filter((url) => !prev.images.includes(url))],
      }))
      toast.success(
        dataUrls.length > 1
          ? tx("Pictures added", "Gambar ditambahkan")
          : tx("Picture added", "Gambar ditambahkan"),
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Could not add picture", "Gagal menambahkan gambar"),
      )
    }
  }

  function addImageUrl() {
    const url = imageUrlDraft.trim()
    if (!url) return
    if (!/^https?:\/\/\S+$/i.test(url) && !url.startsWith("data:image/")) {
      toast.error(tx("Enter a valid image URL (https://…)", "Masukkan URL gambar yang valid (https://…)"))
      return
    }
    setForm((prev) =>
      prev.images.includes(url)
        ? prev
        : { ...prev, images: [...prev.images, url] },
    )
    setImageUrlDraft("")
  }

  function removePicture(index: number) {
    setForm((prev) => ({
      ...prev,
      images: prev.images.filter((_, i) => i !== index),
    }))
  }

  function setPrimaryPicture(index: number) {
    setForm((prev) => {
      if (index <= 0 || index >= prev.images.length) return prev
      const next = [...prev.images]
      const [picked] = next.splice(index, 1)
      return { ...prev, images: [picked, ...next] }
    })
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    resetForm()
    setSheetOpen(true)
  }

  function openEdit(item: InventoryItem) {
    setEditingId(item.id)
    setImageUrlDraft("")
    const known = findProductCategory(item.category)
    const groupId =
      groupForCategory(item.category)?.id ?? known?.groupId ?? defaultFormGroupId()
    const cost = unitCostFor(loadValuationStore(), item)
    setForm({
      name: item.name,
      sku: item.sku,
      groupId,
      category: known ? known.code : "__custom__",
      categoryCustom: known ? "" : item.category,
      quantity: String(item.quantity),
      sellPrice: formatNominalDisplay(item.sellPrice ?? 0),
      unit: item.unit,
      conversions: conversionsFromItem(item),
      lowStockThreshold: String(item.lowStockThreshold),
      status: item.status,
      images: [...item.images],
      showOnPublic: item.showOnPublic,
      barcode: item.barcode ?? "",
      brand: item.brand ?? "",
      description: item.description ?? "",
      hpp: cost > 0 ? formatNominalDisplay(cost) : "",
    })
    setSheetOpen(true)
  }

  function openAdjust(item: InventoryItem) {
    setAdjustItem(item)
    setAdjustDelta("")
    setAdjustOpen(true)
  }

  async function onSaveItem(event: FormEvent) {
    event.preventDefault()
    if (!form.name.trim()) {
      toast.error(tx("Name is required", "Nama wajib diisi"))
      return
    }
    if (!form.sku.trim()) {
      toast.error(tx("SKU is required", "SKU wajib diisi"))
      return
    }

    const quantity = Math.max(0, Number(form.quantity) || 0)
    const lowStockThreshold = Math.max(
      0,
      Math.floor(Number(blankAs(form.lowStockThreshold, DEFAULT_LOW_STOCK_THRESHOLD)) || 0),
    )
    const unit = normalizeUnitCode(form.unit, "pcs")
    const conversions = parseConversionsForm(
      form.conversions.map((row) => ({
        ...row,
        unit: normalizeUnitCode(row.unit, ""),
      })),
      unit,
    )
    const category = resolveFormCategory(form)
    const sku = form.sku.trim().toUpperCase()
    const editingItem = editingId
      ? items.find((item) => item.id === editingId)
      : undefined
    let codePool = items
    if (remote) {
      // Hanya satu halaman yang dimuat: kode unik harus dicek ke master.
      const holders = await findCatalogCodeHolders([
        sku,
        form.barcode,
        ...(editingItem?.extraBarcodes ?? []),
        ...conversions.map((c) => c.barcode ?? ""),
      ])
      if (!holders) {
        toast.error(tx("Master is unreachable", "Master tidak terjangkau"))
        return
      }
      codePool = [...items, ...holders.filter((h) => !items.some((i) => i.id === h.id))]
    }
    const codeCheck = validateInventoryCodesUnique(
      codePool,
      {
        sku,
        barcode: form.barcode.trim(),
        extraBarcodes: editingItem?.extraBarcodes,
        conversions,
      },
      editingId,
    )
    if (!codeCheck.ok) {
      toast.error(codeCheck.message)
      return
    }
    const hppParsed =
      form.hpp.trim() === "" ? null : parseNominalInput(form.hpp)
    const hppRaw =
      hppParsed !== null && Number.isFinite(hppParsed) ? hppParsed : null
    if (form.hpp.trim() !== "" && (hppRaw === null || hppRaw < 0)) {
      toast.error(tx("HPP must be a valid number", "HPP harus angka valid"))
      return
    }
    const sellPrice = Math.max(0, parseNominalInput(form.sellPrice) || 0)
    // #253: warn only (never block) when the price is under the average-cost helper.
    const belowAvg = belowAverageCostWarning(sellPrice, hppRaw ?? 0, formatMoney)
    if (belowAvg) toast.warning(belowAvg)

    if (editingId) {
      const nextItems = items.map((item) =>
          item.id === editingId
            ? {
                ...item,
                name: form.name.trim(),
                sku,
                category,
                quantity,
                sellPrice,
                unit,
                conversions,
                lowStockThreshold,
                images: form.images,
                imageUrl: form.images[0] ?? "",
                showOnPublic: form.showOnPublic,
                barcode: form.barcode.trim(),
                brand: form.brand.trim(),
                description: form.description.trim(),
                status: deriveInventoryStatus(
                  quantity,
                  lowStockThreshold,
                  form.status === "archived" ? "archived" : undefined,
                ),
                updatedAt: businessDate(new Date()),
              }
            : item,
      )
      updateItems(nextItems, { dirtyIds: [editingId] })
      if (hppRaw !== null) {
        persistValuationCostPatch({ [editingId]: hppRaw })
      }
      // E06: qty diubah di form → mutasi penyesuaian agar stok master ikut berubah.
      recordStockAdjustments({
        refNumber: `ADJ-${sku}`,
        notes: tx("Item form quantity edit", "Ubah qty di form item"),
        lines: quantityAdjustmentLines(items, nextItems),
      })
      toast.success(tx("Item updated", "Item diperbarui"))
      recordAudit({
        action: "update",
        module: "Inventory & Warehouse",
        entity: `Item Master ${sku}`,
        details: `Updated item “${form.name.trim()}”.`,
      })
    } else {
      const item = createInventoryItem({
        name: form.name,
        sku,
        category,
        quantity,
        sellPrice,
        unit,
        conversions,
        lowStockThreshold,
        status: form.status === "archived" ? "archived" : undefined,
        images: form.images,
        showOnPublic: form.showOnPublic,
        barcode: form.barcode.trim(),
        brand: form.brand.trim(),
        description: form.description.trim(),
      })
      updateItems([item, ...items], { dirtyIds: [item.id] })
      if (hppRaw !== null) {
        persistValuationCostPatch({ [item.id]: hppRaw })
      }
      toast.success(tx("Item added", "Item ditambahkan"))
      recordAudit({
        action: "create",
        module: "Inventory & Warehouse",
        entity: `Item Master ${item.sku}`,
        details: `Created item “${item.name}”.`,
      })
    }

    setSheetOpen(false)
    resetForm()
  }

  const [pendingDelete, setPendingDelete] = useState<InventoryItem | null>(null)

  /** E17: hapus Item Master selalu lewat dialog konfirmasi. */
  function onDelete(id: string) {
    if (isLanSlaveDevice()) {
      toast.error(tx("Items can only be deleted from the master PC.", "Item hanya bisa dihapus dari PC master."))
      return
    }
    const target = items.find((item) => item.id === id)
    if (target) setPendingDelete(target)
  }

  function confirmDelete(id: string) {
    const removed = items.find((item) => item.id === id)
    updateItems(items.filter((item) => item.id !== id), { deletedIds: [id] })
    toast.success(tx("Item removed", "Item dihapus"))
    if (removed) {
      recordAudit({
        action: "delete",
        module: "Inventory & Warehouse",
        entity: `Item Master ${removed.sku}`,
        details: `Deleted item “${removed.name}”.`,
      })
    }
  }

  function onBulkDelete(ids: string[]) {
    if (isLanSlaveDevice()) {
      toast.error(tx("Items can only be deleted from the master PC.", "Item hanya bisa dihapus dari PC master."))
      return
    }
    const idSet = new Set(ids)
    const removed = ids.length
    updateItems(items.filter((item) => !idSet.has(item.id)), { deletedIds: ids })
    toast.success(tx(`Removed ${removed} item${removed > 1 ? "s" : ""}`, `${removed} item dihapus`))
    recordAudit({
      action: "delete",
      module: "Inventory & Warehouse",
      entity: "Item Master",
      details:
        removed === 1
          ? "Deleted 1 inventory item."
          : `Deleted ${removed} inventory items.`,
      metadata: { count: removed },
    })
  }

  async function onExportImportCsv() {
    const all = await getAllItems()
    if (!all) return
    const stamp = businessDate(new Date())
    const costs = loadValuationStore().costs
    downloadCsv(
      `inventory-master-${stamp}.csv`,
      [...INVENTORY_CSV_HEADERS],
      inventoryToCsvRows(all, costs),
      { title: tx("Inventory master (re-import)", "Master persediaan (untuk impor ulang)") },
    )
    toast.success(
      tx(
        `${all.length} item diekspor`,
        `Diekspor ${all.length} item (format impor)`,
      ),
    )
    recordAudit({
      action: "export",
      module: "Inventory & Warehouse",
      entity: "Item Master",
      details: `Exported ${all.length} inventory items to re-import CSV.`,
      metadata: { format: "csv", kind: "import", rows: all.length },
    })
  }

  async function onExportPersediaanReport() {
    const all = await getAllItems()
    if (!all) return
    const stamp = businessDate(new Date())
    const rows = buildPersediaanReportRows(all)
    const summary = summarizePersediaanReport(rows)
    downloadCsv(
      `laporan-persediaan-${stamp}.csv`,
      [...PERSEDIAAN_REPORT_HEADERS],
      persediaanReportToCsvRows(rows),
      {
        title: tx(
          `Merchandise stock report · ${summary.skuCount} SKUs · sell value ${formatMoney(summary.totalSellValue)}`,
          `Laporan Persediaan · ${summary.skuCount} SKU · nilai jual ${formatMoney(summary.totalSellValue)}`,
        ),
      },
    )
    toast.success(
      tx(
        `Exported stock report (${rows.length} SKUs)`,
        `Laporan persediaan diekspor (${rows.length} SKU)`,
      ),
    )
    recordAudit({
      action: "export",
      module: "Inventory & Warehouse",
      entity: "Stock Report",
      details: `Exported persediaan report (${rows.length} SKUs, sell value ${summary.totalSellValue}).`,
      metadata: { format: "csv", kind: "persediaan-report", rows: rows.length },
    })
  }

  async function onPrintPersediaanReport() {
    toast.message(tx("Building stock report…", "Menyusun laporan persediaan…"))
    // Jangan render 28k <tr> di React — bangun HTML sekali lalu print.
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0)
    })
    const all = await getAllItems()
    if (!all) return
    const rows = buildPersediaanReportRows(all)
    const summary = summarizePersediaanReport(rows)
    if (rows.length === 0) {
      toast.dismiss()
      toast.error(tx("No items to print", "Tidak ada item untuk dicetak"))
      return
    }
    const escape = (value: string) =>
      value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
    const bodyRows = rows
      .map(
        (row) =>
          `<tr>
            <td style="border:1px solid #ccc;padding:2px 4px;font-family:monospace">${escape(row.sku)}</td>
            <td style="border:1px solid #ccc;padding:2px 4px">${escape(row.name)}</td>
            <td style="border:1px solid #ccc;padding:2px 4px">${escape(row.category)}</td>
            <td style="border:1px solid #ccc;padding:2px 4px;text-align:right">${row.quantity}</td>
            <td style="border:1px solid #ccc;padding:2px 4px">${escape(row.unit)}</td>
            <td style="border:1px solid #ccc;padding:2px 4px;text-align:right;white-space:nowrap">${escape(formatMoney(row.sellPrice))}</td>
            <td style="border:1px solid #ccc;padding:2px 4px;text-align:right;white-space:nowrap;font-weight:600">${escape(formatMoney(row.stockValue))}</td>
            <td style="border:1px solid #ccc;padding:2px 4px">${escape(row.status)}</td>
          </tr>`,
      )
      .join("")
    const html = `
      <h1 style="font-size:16px;margin:0 0 8px">${escape(tx("Merchandise Stock Report", "Laporan Persediaan"))}</h1>
      <p style="font-size:11px;margin:0 0 10px">${escape(
        tx(
          `${summary.skuCount} SKUs · ${summary.totalUnits} units · sell value ${formatMoney(summary.totalSellValue)}`,
          `${summary.skuCount} SKU · ${summary.totalUnits} unit · nilai jual ${formatMoney(summary.totalSellValue)}`,
        ),
      )}</p>
      <table style="width:100%;border-collapse:collapse;font-size:10px;line-height:1.3">
        <thead>
          <tr>
            ${PERSEDIAAN_REPORT_HEADERS.map(
              (h) =>
                `<th style="border:1px solid #ccc;padding:2px 4px;text-align:${
                  h === "Stok" || h === "Harga Jual" || h === "Nilai Stok" ? "right" : "left"
                }">${escape(h)}</th>`,
            ).join("")}
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
      <p style="font-size:11px;margin-top:8px;font-weight:600">
        ${escape(tx("Total sell value", "Total nilai jual"))}
        ${escape(formatMoney(summary.totalSellValue))}
        · ${summary.totalUnits} ${escape(tx("units", "unit"))} · ${summary.skuCount} SKU
      </p>
    `
    toast.message(tx("Opening print dialog…", "Membuka dialog cetak…"))
    const result = await printHtmlBody(html, {
      title: tx("Merchandise Stock Report", "Laporan Persediaan"),
    })
    toast.dismiss()
    if (!result.ok) toast.error(result.error)
  }

  async function onDownloadTemplate() {
    try {
      const blob = new Blob([`\uFEFF${inventoryCsvTemplateText()}`], {
        type: "text/csv;charset=utf-8",
      })
      const { saveBlob } = await import("@/lib/save-blob")
      const path = await saveBlob(blob, "inventory-import-template.csv")
      toast.success(
        tx(
          `Template saved to Downloads: ${path}`,
          `Template disimpan ke Downloads: ${path}`,
        ),
      )
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : ""
      toast.error(
        detail
          ? tx(`Download failed: ${detail}`, `Gagal mengunduh: ${detail}`)
          : tx("Could not download template", "Gagal mengunduh template"),
      )
    }
  }

  async function onImportFileChange(file: File | null) {
    setImportPreview(null)
    setImportFileText(null)
    if (!file) return
    const name = file.name.toLowerCase()
    const isCsv =
      /\.csv$/i.test(name) ||
      (Boolean(file.type) && file.type.includes("csv"))
    const isXlsx =
      /\.xlsx$/i.test(name) ||
      file.type ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    if (!isCsv && !isXlsx) {
      toast.error(
        tx("Please choose a .csv or .xlsx file", "Pilih file .csv atau .xlsx"),
      )
      return
    }
    try {
      let text: string
      if (isXlsx) {
        const { readFirstSheetRows, sheetRowsToCsv } = await import(
          "@/lib/xlsx-first-sheet"
        )
        const rows = await readFirstSheetRows(file)
        text = sheetRowsToCsv(rows)
      } else {
        text = await file.text()
      }
      const useLegacyCatalog =
        /average_cost|catalog-legacy|lunakeras/i.test(file.name) ||
        /average_cost/i.test(text.slice(0, 400))
      const parsed = useLegacyCatalog
        ? parseLegacyCatalogCsv(text)
        : parseInventoryCsv(text)
      setImportFileText(text)
      setImportPreview({
        fileName: file.name,
        draftCount: parsed.drafts.length,
        parseErrors: parsed.errors.slice(0, 8),
        legacyFormat: Boolean(parsed.legacyFormat),
      })
      if (parsed.drafts.length === 0 && parsed.errors.length > 0) {
        toast.error(parsed.errors[0]?.message ?? "File tidak valid")
      } else if (useLegacyCatalog) {
        toast.message(
          tx(
            "Legacy catalog — HPP from average_cost will wire to valuation.",
            "Katalog aplikasi lama — HPP dari average_cost masuk ke valuasi.",
          ),
        )
      } else if (parsed.legacyFormat) {
        toast.message(
          tx(
            "Legacy ERP export detected — rows grouped by SKU/UOM.",
            "Export ERP lama terdeteksi — baris digabung per SKU/UOM.",
          ),
        )
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : ""
      toast.error(
        detail
          ? tx(`Could not read file: ${detail}`, `Gagal membaca file: ${detail}`)
          : tx("Could not read file", "Gagal membaca file"),
      )
    }
  }

  async function onConfirmImport() {
    if (!importFileText) {
      toast.error(
        tx("Choose a CSV/XLSX file first", "Pilih file CSV/XLSX dulu"),
      )
      return
    }
    setImportBusy(true)
    try {
      const useLegacyCatalog =
        /average_cost|catalog-legacy|lunakeras/i.test(importPreview?.fileName ?? "") ||
        /average_cost/i.test(importFileText.slice(0, 400))
      const parsed = useLegacyCatalog
        ? parseLegacyCatalogCsv(importFileText)
        : parseInventoryCsv(importFileText)
      if (parsed.drafts.length === 0) {
        toast.error(
          tx("No valid rows to import", "Tidak ada baris valid untuk diimpor"),
        )
        return
      }
      const all = await getAllItems()
      if (!all) return
      const result = applyInventoryImport(all, parsed.drafts, importMode)
      if (!persistInventory(result.items)) {
        toast.error(
          tx(
            "Storage full — import could not be saved.",
            "Penyimpanan penuh — impor tidak bisa disimpan.",
          ),
        )
        return
      }
      if (Object.keys(result.costsByItemId).length > 0) {
        persistValuationCostPatch(result.costsByItemId)
      }
      // E06: SKU yang diperbarui dengan qty berbeda → mutasi penyesuaian.
      recordStockAdjustments({
        refNumber: "ADJ-IMPORT",
        notes: tx("CSV import quantity update", "Impor CSV memperbarui qty"),
        lines: quantityAdjustmentLines(all, result.items),
      })
      // Server-only: jangan simpan 30k baris hasil impor sebagai himpunan kerja di perangkat ini.
      if (remote) {
        resetRemoteCatalogWorkingSet()
        setRefreshTick((n) => n + 1)
      }
      setImportOpen(false)
      setImportPreview(null)
      setImportFileText(null)
      const parts = [
        result.created
          ? tx(`${result.created} created`, `${result.created} ditambah`)
          : null,
        result.updated
          ? tx(`${result.updated} updated`, `${result.updated} diperbarui`)
          : null,
        result.skipped
          ? tx(`${result.skipped} skipped`, `${result.skipped} dilewati`)
          : null,
      ].filter(Boolean)
      toast.success(
        tx("Import finished", "Impor selesai"),
        { description: parts.join(" · ") || undefined },
      )
      recordAudit({
        action: "create",
        module: "Inventory & Warehouse",
        entity: "Item Master",
        details: `Imported inventory: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped.`,
        metadata: {
          created: result.created,
          updated: result.updated,
          skipped: result.skipped,
          mode: importMode,
          hppUpdated: Object.keys(result.costsByItemId).length,
          legacyFormat: Boolean(parsed.legacyFormat),
        },
      })
      pushNotification({
        title: tx("Inventory import finished", "Impor persediaan selesai"),
        body: parts.join(" · ") || tx("File applied.", "File diterapkan."),
        category: "system",
      })
      if (parsed.errors.length > 0) {
        toast.message(
          tx(
            `${parsed.errors.length} row warning(s)`,
            `${parsed.errors.length} peringatan baris`,
          ),
        )
      }
    } finally {
      setImportBusy(false)
    }
  }

  function onConfirmAdjust(event: FormEvent) {
    event.preventDefault()
    if (!adjustItem) return
    const delta = Math.trunc(Number(adjustDelta) || 0)
    if (delta === 0) {
      toast.error(tx("Enter a non-zero adjustment", "Isi penyesuaian bukan nol"))
      return
    }
    const next = adjustInventoryQuantity(adjustItem, delta)
    updateItems(
      items.map((item) => (item.id === adjustItem.id ? next : item)),
      { dirtyIds: [adjustItem.id] },
    )
    // E06: kirim delta ke master sebagai mutasi penyesuaian (qty snapshot diabaikan server).
    const adjEntries = recordStockAdjustmentEntries({
      refNumber: `ADJ-${adjustItem.sku}`,
      notes: tx("Manual stock adjustment", "Penyesuaian stok manual"),
      lines: [{ itemId: adjustItem.id, sku: adjustItem.sku, name: adjustItem.name, unit: adjustItem.unit, quantity: delta }],
    })
    // Audit: the stock change also moves Persediaan in the GL at FIFO cost from the master
    // (− draws the oldest layers, + is valued at the latest purchase cost), never the average.
    const adjRef = `ADJ ${adjustItem.id} ${Date.now().toString(36)}`
    queueFifoJournal({
      kind: "stock-adj",
      id: adjRef,
      ref: adjRef,
      memo: `Penyesuaian stok ${adjustItem.sku} (${delta > 0 ? "+" : ""}${delta})`,
      date: businessDate(new Date()),
      movements: adjEntries,
    })
    void flushFifoJournals()
    setAdjustOpen(false)
    setAdjustItem(null)
    toast.success(
      delta > 0
        ? `Ditambah ${delta} ${adjustItem.unit}`
        : `Dikurangi ${Math.abs(delta)} ${adjustItem.unit}`,
    )
  }

  const rowActions = useLatestHandlers({ onDelete, openLabelPrint })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<InventoryItem>(),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Product", "Produk")} />
          ),
          cell: ({ row }) => (
            <div className="flex min-w-0 items-center gap-3">
              <ItemThumbnail item={row.original} />
              <div className="flex min-w-0 flex-col gap-0.5">
                <RowDetailButton
                  className="font-medium"
                  onOpen={() => setDetailItem(row.original)}
                >
                  {row.original.name}
                </RowDetailButton>
                <span className="font-mono text-xs text-muted-foreground">
                  {row.original.sku}
                  {row.original.barcode
                    ? ` · ${row.original.barcode}`
                    : ""}
                </span>
                {row.original.brand ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {row.original.brand}
                  </span>
                ) : null}
              </div>
            </div>
          ),
          enableHiding: false,
        }),
        columnHelper.accessor("showOnPublic", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Public", "Publik")} />
          ),
          cell: ({ row }) =>
            row.original.showOnPublic ? (
              <Badge variant="outline" className="gap-1 px-1.5">
                <GlobeIcon className="size-3.5 text-primary" />
                Publik
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground">Privat</span>
            ),
        }),
        columnHelper.accessor("category", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Category", "Kategori")} />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">
              {categoryLabel(row.original.category)}
            </span>
          ),
        }),
        columnHelper.accessor("quantity", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Stock", "Stok")} />
          ),
          cell: ({ row }) => {
            const low =
              row.original.status === "low_stock" ||
              row.original.status === "out_of_stock"
            return (
              <div className="flex flex-col gap-0.5">
                <span
                  className={cn(
                    "tabular-nums font-medium",
                    low && "text-destructive",
                  )}
                >
                  {row.original.quantity}{" "}
                  <span className="font-normal text-muted-foreground">
                    {unitLabel(row.original.unit)}
                  </span>
                </span>
                {row.original.conversions.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {formatStockWithConversions(row.original).split(" · ").slice(1).join(" · ")}
                  </span>
                ) : null}
                <span className="text-xs tabular-nums text-muted-foreground">
                  Menipis bila ≤{row.original.lowStockThreshold}
                </span>
              </div>
            )
          },
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Status", "Status")} />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.accessor("updatedAt", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title={tx("Updated", "Diperbarui")} />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.updatedAt)}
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
                  onClick={(event) => event.stopPropagation()}
                >
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => setDetailItem(row.original)}>
                  Lihat
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openEdit(row.original)}>
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openAdjust(row.original)}>
                  Sesuaikan stok
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions.openLabelPrint(row.original)}
                >
                  <PrinterIcon className="size-3.5" />
                  {tx("Print barcode label", "Cetak label barcode")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions.onDelete(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [items, rowActions, tx],
  )
  const tableColumns = useMemo(
    () =>
      remote
        ? (limitSortableColumns(columns as unknown as SortableColumnLike[], CATALOG_SORT_FIELDS) as unknown as typeof columns)
        : columns,
    [remote, columns],
  )

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {tx("Item Master (SKU)", "Master Item (SKU)")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Manage SKUs, stock levels, and low-stock alerts offline. Synced to the master database when online. Import/export via CSV.",
              "Kelola SKU, barcode, multi-UOM, HPP, dan stok secara offline. Disinkronkan ke master saat online. Impor/ekspor CSV atau XLSX.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {catalogUiReady ? (
            <>
              <Badge variant="secondary">{counts.total} SKU</Badge>
              <Badge variant={counts.low > 0 ? "destructive" : "outline"}>
                {counts.low} {tx("low", "menipis")}
              </Badge>
              <Badge variant="outline">{counts.out} {tx("out", "habis")}</Badge>
            </>
          ) : (
            <>
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setImportOpen(true)
              setImportPreview(null)
              setImportFileText(null)
            }}
          >
            <FileUpIcon data-icon="inline-start" />
            {tx("Import", "Impor")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={items.length === 0}
              >
                <DownloadIcon data-icon="inline-start" />
                {tx("Export", "Ekspor")}
                <ChevronDownIcon className="size-3.5 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem
                onClick={onExportPersediaanReport}
                disabled={items.length === 0}
              >
                <DownloadIcon className="size-3.5" />
                {tx("Stock report (sell value)", "Laporan Persediaan (nilai jual)")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onExportImportCsv}>
                <DownloadIcon className="size-3.5" />
                {tx("CSV for re-import", "CSV untuk impor ulang")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={items.length === 0}
            onClick={() => void onPrintPersediaanReport()}
          >
            <PrinterIcon data-icon="inline-start" />
            {tx("Print report", "Cetak laporan")}
          </Button>
        </div>
      </div>

      {!catalogUiReady ? (
        <div
          className={cn(
            "flex min-w-0 flex-col",
            remote && remoteError &&
              "min-h-[30vh] items-center justify-center gap-2 rounded-lg border border-dashed text-sm text-muted-foreground",
          )}
        >
          {remote && remoteError ? (
            <>
              <p>{tx("Master is unreachable.", "Master tidak terjangkau.")}</p>
              <Button type="button" size="sm" onClick={() => setRefreshTick((n) => n + 1)}>
                {tx("Retry", "Coba lagi")}
              </Button>
            </>
          ) : (
            <TableSkeleton rows={10} columns={7} label={tx("Loading catalog", "Memuat katalog")} className="w-full" />
          )}
        </div>
      ) : (
      <ResourceDataTable
        data={filtered} dateFilter={DATE_FILTERS.masterUpdated}
        columns={tableColumns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder={tx(
          "Search name, SKU, barcode, brand…",
          "Cari nama, SKU, barcode, merek…",
        )}
        initialPageSize={25}
        pageSizes={[10, 25, 50, 100]}
        // Remote: `filtered` is one server page; the master sorts (master-sortable columns only).
        // Local: full list; the table sorts all rows, then pages.
        manualPagination={remote}
        sorting={remote && remoteSortSupported ? remoteSorting : undefined}
        onSortingChange={remote && remoteSortSupported ? setRemoteSorting : undefined}
        paginateClientSide={!remote}
        rowCount={remote ? (remotePage?.total ?? 0) : filtered.length}
        pagination={pagination}
        onPaginationChange={setPagination}
        batchEntityName="item"
        onBatchDelete={onBulkDelete}
        addLabel={tx("Add item", "Tambah Item")}
        onAddClick={openCreate}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title={tx("Category", "Kategori")}
              options={categoryFilterOptions}
              value={categoryFilters}
              onValueChange={setCategoryFilters}
              facets={categoryFacets}
            />
            <DataTableFacetedFilter
              title={tx("Status", "Status")}
              options={INVENTORY_STATUSES}
              value={statusFilters}
              onValueChange={setStatusFilters}
              facets={statusFacets}
            />
            <DataTableFacetedFilter
              title={tx("Stock", "Stok")}
              options={STOCK_FILTERS}
              value={stockFilters}
              onValueChange={setStockFilters}
              facets={stockFacets}
            />
            {isFiltered ? (
              <DataTableToolbarReset onReset={resetFilters} />
            ) : null}
          </div>
        }
      />
      )}

      {catalogUiReady && items.length === 0 && !isFiltered ? (
        <p className="text-muted-foreground -mt-2 text-center text-sm">
          {tx(
            "No products yet — add one manually or import CSV/XLSX (use the template).",
            "Belum ada produk — tambah manual atau impor CSV/XLSX (pakai template).",
          )}
        </p>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={tx(`Delete item “${pendingDelete?.name ?? ""}”?`, `Hapus item “${pendingDelete?.name ?? ""}”?`)}
        description={tx(
          "The item disappears from POS catalogs on all cashiers; carts holding it will be warned. Sales history is kept.",
          "Item hilang dari katalog semua kasir; keranjang yang memuatnya akan diberi peringatan. Riwayat penjualan tetap tersimpan.",
        )}
        confirmLabel={tx("Delete", "Hapus")}
        cancelLabel={tx("Cancel", "Batal")}
        onConfirm={() => {
          if (pendingDelete) confirmDelete(pendingDelete.id)
        }}
      />
      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? tx("Edit item", "Edit Item") : tx("New item", "Item Baru")}
        description={
          editingId
            ? tx("Update product details and stock thresholds.", "Perbarui detail produk dan batas stok.")
            : tx("Add a product SKU to the local inventory list.", "Tambahkan SKU produk ke daftar persediaan lokal.")
        }
        footer={
          <div className="flex flex-wrap items-center gap-2">
            {editingId ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const item = items.find((row) => row.id === editingId)
                  if (item) openLabelPrint(item)
                }}
              >
                <PrinterIcon />
                {tx("Print label", "Cetak label")}
              </Button>
            ) : null}
            <CreateSheetSubmit form="inventory-item-form">
              <PlusIcon />
              {editingId ? tx("Save changes", "Simpan Perubahan") : tx("Add item", "Tambah Item")}
            </CreateSheetSubmit>
          </div>
        }
      >
        <form
          id="inventory-item-form"
          className="grid gap-4"
          onSubmit={onSaveItem}
        >
          <div className="grid gap-2">
            <Label htmlFor="inv-name">{tx("Name", "Nama")}</Label>
            <Input
              id="inv-name"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. Espresso beans (1kg)"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="inv-sku">SKU</Label>
            <Input
              id="inv-sku"
              value={form.sku}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, sku: e.target.value }))
              }
              placeholder="e.g. BEV-ESP-1KG"
              className="font-mono uppercase"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="inv-barcode">
                {tx("Barcode (base unit)", "Barcode (satuan dasar)")}
              </Label>
              <Input
                id="inv-barcode"
                value={form.barcode}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, barcode: e.target.value }))
                }
                placeholder="EAN / UPC / kode toko"
                className="font-mono"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inv-brand">{tx("Brand", "Merek")}</Label>
              <Input
                id="inv-brand"
                value={form.brand}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, brand: e.target.value }))
                }
                placeholder={tx("Optional", "Opsional")}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="inv-description">
              {tx("Description", "Deskripsi")}
            </Label>
            <Textarea
              id="inv-description"
              value={form.description}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, description: e.target.value }))
              }
              placeholder={tx(
                "Optional product notes",
                "Catatan produk (opsional)",
              )}
              rows={2}
            />
          </div>
          <div className="grid gap-2">
            <Label>{tx("Product Pictures", "Gambar Produk")}</Label>
            {form.images.length > 0 ? (
              <div className="grid gap-2">
                <img
                  src={form.images[0]}
                  alt={form.name || tx("Product picture", "Gambar produk")}
                  className="aspect-square w-full rounded-lg object-cover"
                />
                <div className="flex flex-wrap gap-2">
                  {form.images.map((src, index) => (
                    <div key={`${src.slice(0, 32)}-${index}`} className="group relative">
                      <img
                        src={src}
                        alt={tx(`Picture ${index + 1}`, `Gambar ${index + 1}`)}
                        className={cn(
                          "size-16 rounded-lg object-cover",
                          index === 0 && "ring-2 ring-primary",
                        )}
                      />
                      <div className="absolute inset-x-0 -bottom-1 flex justify-center gap-1">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant={index === 0 ? "default" : "secondary"}
                          onClick={() => setPrimaryPicture(index)}
                          aria-label={
                            index === 0
                              ? tx("Primary picture", "Gambar utama")
                              : tx("Set as primary picture", "Jadikan gambar utama")
                          }
                          title={index === 0 ? tx("Primary", "Utama") : tx("Set as primary", "Jadikan utama")}
                        >
                          <StarIcon />
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="destructive"
                          onClick={() => removePicture(index)}
                          aria-label={tx(`Remove picture ${index + 1}`, `Hapus gambar ${index + 1}`)}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  {tx(
                    "First picture is the primary picture used in POS and on the public page. Star another picture to make it primary.",
                    "Gambar pertama adalah gambar utama untuk POS dan halaman publik. Bintang gambar lain untuk menjadikannya utama.",
                  )}
                </p>
              </div>
            ) : (
              <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
                {tx("No picture yet", "Belum ada gambar")}
              </div>
            )}
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" asChild>
                <label htmlFor="inv-picture-upload" className="cursor-pointer">
                  <ImagePlusIcon />
                  {tx("Upload Picture", "Unggah Gambar")}
                </label>
              </Button>
              <input
                id="inv-picture-upload"
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(event) => {
                  void onUploadPictures(event.target.files)
                  event.target.value = ""
                }}
              />
            </div>
            <div className="flex gap-2">
              <Input
                value={imageUrlDraft}
                onChange={(e) => setImageUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addImageUrl()
                  }
                }}
                placeholder={tx("Paste image URL (https://…)", "Tempel URL gambar (https://…)")}
                inputMode="url"
              />
              <Button
                type="button"
                variant="outline"
                onClick={addImageUrl}
                disabled={!imageUrlDraft.trim()}
              >
                {tx("Add URL", "Tambah URL")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Uploads are resized to max 800px before saving, so local storage does not fill up quickly.",
                "Unggahan diperkecil maks. 800px sebelum disimpan agar penyimpanan lokal tidak cepat penuh.",
              )}
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="grid gap-0.5">
              <Label htmlFor="inv-show-public">{tx("Show on Public Page", "Tampilkan di Halaman Publik")}</Label>
              <p className="text-xs text-muted-foreground">
                {tx(
                  "Allow this item (with its primary picture) to appear on a future public page.",
                  "Izinkan item ini (beserta gambar utamanya) tampil di halaman publik.",
                )}
              </p>
            </div>
            <Switch
              id="inv-show-public"
              checked={form.showOnPublic}
              onCheckedChange={(checked) =>
                setForm((prev) => ({ ...prev, showOnPublic: checked }))
              }
            />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{tx("Group", "Grup")}</Label>
              <SearchableSelect
                value={form.groupId || defaultFormGroupId()}
                onValueChange={(value) =>
                  setForm((prev) => {
                    const cats =
                      categorySelectOptions().find((g) => g.groupId === value)?.categories ??
                      []
                    const keep =
                      prev.category === "__custom__" ||
                      cats.some((c) => c.value === prev.category)
                    return {
                      ...prev,
                      groupId: value,
                      category: keep ? prev.category : cats[0]?.value ?? "__custom__",
                      categoryCustom: keep ? prev.categoryCustom : "",
                    }
                  })
                }
                placeholder={tx("Group", "Grup")}
                searchPlaceholder={tx("Search group…", "Cari grup…")}
                options={listActiveGroups().map((group) => ({
                  value: group.id,
                  label: group.name,
                }))}
              />
            </div>
            <div className="grid gap-2">
              <Label>{tx("Category", "Kategori")}</Label>
              <SearchableSelect
                value={form.category}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    category: value as InventoryCategory,
                    categoryCustom:
                      value === "__custom__" ? prev.categoryCustom : "",
                  }))
                }
                placeholder={tx("Category", "Kategori")}
                searchPlaceholder={tx("Search category…", "Cari kategori…")}
                options={[
                  ...(
                    categorySelectOptions().find((g) => g.groupId === form.groupId)
                      ?.categories ?? []
                  ).map((category) => ({ value: category.value, label: category.label })),
                  { value: "__custom__", label: tx("Custom…", "Kustom…") },
                ]}
              />
              {form.category === "__custom__" ? (
                <Input
                  id="inv-category-custom"
                  value={form.categoryCustom}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      categoryCustom: e.target.value,
                    }))
                  }
                  placeholder={tx("Type category name", "Ketik nama kategori")}
                />
              ) : null}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="inv-qty">{tx("Quantity (base unit)", "Stok (satuan dasar)")}</Label>
              <Input
                id="inv-qty"
                type="number"
                min={0}
                inputMode="numeric"
                value={form.quantity}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, quantity: e.target.value }))
                }
                placeholder="0"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inv-unit">{tx("Base unit", "Satuan dasar")}</Label>
              <UnitCombobox
                id="inv-unit"
                value={form.unit}
                onValueChange={(code) =>
                  setForm((prev) => ({ ...prev, unit: code }))
                }
                placeholder={tx("Select base unit", "Pilih satuan dasar")}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="inv-sell-price">
                {tx(
                  "Sell price / base (POS)",
                  "Harga jual / dasar (POS)",
                )}
              </Label>
              <AmountInput
                id="inv-sell-price"
                value={form.sellPrice}
                onValueChange={(sellPrice) =>
                  setForm((prev) => ({ ...prev, sellPrice }))
                }
                placeholder="0"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inv-hpp">
                {tx("Average cost (helper)", "HPP rata-rata (acuan)")}
              </Label>
              <AmountInput
                id="inv-hpp"
                value={form.hpp}
                onValueChange={(hpp) => setForm((prev) => ({ ...prev, hpp }))}
                placeholder={tx("Cost per base unit", "HPP per satuan dasar")}
              />
            </div>
          </div>
          {belowAverageCostWarning(
            parseNominalInput(form.sellPrice) || 0,
            parseNominalInput(form.hpp) || 0,
            formatMoney,
          ) ? (
            <p className="-mt-2 text-xs text-amber-700 dark:text-amber-300" data-testid="inv-below-average-cost">
              {belowAverageCostWarning(parseNominalInput(form.sellPrice) || 0, parseNominalInput(form.hpp) || 0, formatMoney)}
            </p>
          ) : null}
          <p className="text-muted-foreground -mt-2 text-xs">
            {tx(
              "Sell price = POS. Average cost is a pricing helper only (set here, by CSV import, or updated by goods receipts); COGS and inventory value use FIFO actual cost from purchases. Set sell 0 to hide from POS unless an alternate unit has a price.",
              "Harga jual = POS. HPP rata-rata hanya acuan harga jual (diatur di sini, impor CSV, atau diperbarui penerimaan barang); HPP yang dibukukan dan nilai persediaan memakai HPP aktual FIFO dari pembelian. Harga jual 0 menyembunyikan dari POS kecuali satuan alternatif punya harga.",
            )}
          </p>
          <div className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label>{tx("Unit conversions", "Konversi satuan")}</Label>
                <p className="text-muted-foreground text-xs">
                  {tx(
                    "e.g. 1 dus = 24 pcs. Stock stays in the base unit; optional barcode per unit for POS scan.",
                    "Mis. 1 dus = 24 pcs. Stok tetap satuan dasar; barcode per satuan opsional untuk scan POS.",
                  )}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    conversions: [
                      ...prev.conversions,
                      {
                        unit: "",
                        factorToBase: "",
                        sellPrice: "",
                        barcode: "",
                      },
                    ],
                  }))
                }
              >
                <PlusIcon data-icon="inline-start" />
                {tx("Add unit", "Tambah satuan")}
              </Button>
            </div>
            {form.conversions.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {tx("No alternate units yet.", "Belum ada satuan alternatif.")}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {form.conversions.map((row, index) => (
                  <li
                    key={index}
                    className="grid gap-2 rounded-md border border-dashed p-2"
                  >
                    <div className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                      <div className="grid gap-1">
                        <Label className="text-xs">
                          {tx("Unit", "Satuan")}
                        </Label>
                        <UnitCombobox
                          value={row.unit}
                          exclude={[
                            form.unit,
                            ...form.conversions
                              .map((c, i) => (i === index ? "" : c.unit))
                              .filter(Boolean),
                          ]}
                          placeholder={tx("Select unit", "Pilih satuan")}
                          onValueChange={(code) =>
                            setForm((prev) => ({
                              ...prev,
                              conversions: prev.conversions.map((c, i) =>
                                i === index ? { ...c, unit: code } : c,
                              ),
                            }))
                          }
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-xs">
                          {tx(
                            `= base (${unitLabel(form.unit || "pcs")})`,
                            `= dasar (${unitLabel(form.unit || "pcs")})`,
                          )}
                        </Label>
                        <Input
                          type="number"
                          min={0.0001}
                          step="any"
                          inputMode="decimal"
                          value={row.factorToBase}
                          placeholder="24"
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              conversions: prev.conversions.map((c, i) =>
                                i === index
                                  ? { ...c, factorToBase: e.target.value }
                                  : c,
                              ),
                            }))
                          }
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-xs">
                          {tx("Price (opt.)", "Harga (ops.)")}
                        </Label>
                        <AmountInput
                          value={row.sellPrice}
                          placeholder={tx("auto", "otomatis")}
                          onValueChange={(sellPrice) =>
                            setForm((prev) => ({
                              ...prev,
                              conversions: prev.conversions.map((c, i) =>
                                i === index ? { ...c, sellPrice } : c,
                              ),
                            }))
                          }
                        />
                      </div>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={tx("Remove unit", "Hapus satuan")}
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            conversions: prev.conversions.filter(
                              (_, i) => i !== index,
                            ),
                          }))
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    </div>
                    <div className="grid gap-1">
                      <Label className="text-xs">
                        {tx("Barcode (opt.)", "Barcode (ops.)")}
                      </Label>
                      <Input
                        value={row.barcode}
                        className="font-mono"
                        placeholder={tx(
                          "Scan code for this unit",
                          "Kode scan untuk satuan ini",
                        )}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            conversions: prev.conversions.map((c, i) =>
                              i === index
                                ? { ...c, barcode: e.target.value }
                                : c,
                            ),
                          }))
                        }
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="inv-threshold">{tx("Low-stock threshold", "Batas stok menipis")}</Label>
            <Input
              id="inv-threshold"
              type="number"
              min={0}
              inputMode="numeric"
              value={form.lowStockThreshold}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  lowStockThreshold: e.target.value,
                }))
              }
              placeholder={DEFAULT_LOW_STOCK_THRESHOLD}
            />
          </div>
          <div className="grid gap-2">
            <Label>Paksa status</Label>
            <Select
              value={form.status}
              onValueChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  status: value as InventoryStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {INVENTORY_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Status stok otomatis tersedia / menipis / habis mengikuti qty, kecuali diarsipkan.
            </p>
          </div>
        </form>
      </CreateSheet>

      <Dialog
        open={detailItem !== null}
        onOpenChange={(open) => {
          if (!open) setDetailItem(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <EyeIcon className="size-4 text-muted-foreground" />
              {detailItem?.name ?? "Detail Item"}
            </DialogTitle>
            <DialogDescription>
              {detailItem
                ? `${detailItem.sku} · ${categoryLabel(detailItem.category)} · ${formatStockWithConversions(detailItem)}`
                : "Detail item."}
            </DialogDescription>
          </DialogHeader>
          {detailItem ? (
            <div className="grid gap-3">
              {primaryImage(detailItem) ? (
                <img
                  src={primaryImage(detailItem)}
                  alt={detailItem.name}
                  className="aspect-square w-full rounded-lg object-cover"
                />
              ) : (
                <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-primary/15 text-3xl font-medium text-primary">
                  {itemInitials(detailItem.name)}
                </div>
              )}
              {detailItem.images.length > 1 ? (
                <div className="flex flex-wrap gap-2">
                  {detailItem.images.map((src, index) => (
                    <img
                      key={`${src.slice(0, 32)}-${index}`}
                      src={src}
                      alt={`Gambar ${detailItem.name} ${index + 1}`}
                      className={cn(
                        "size-16 rounded-lg object-cover",
                        index === 0 && "ring-2 ring-primary",
                      )}
                    />
                  ))}
                </div>
              ) : null}
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <div>
                  <dt className="text-muted-foreground text-xs">{tx("Barcode", "Barcode")}</dt>
                  <dd className="font-mono">
                    {detailItem.barcode || "—"}
                    {detailItem.extraBarcodes?.length
                      ? ` · ${detailItem.extraBarcodes.join(", ")}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {tx("Brand", "Merek")}
                  </dt>
                  <dd>{detailItem.brand || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {tx("Average cost (helper)", "HPP rata-rata (acuan)")}
                  </dt>
                  <dd className="tabular-nums">
                    {unitCostFor(loadValuationStore(), detailItem) || "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">
                    {tx("Sell price", "Harga jual")}
                  </dt>
                  <dd className="tabular-nums">{detailItem.sellPrice}</dd>
                </div>
                {detailItem.description ? (
                  <div className="col-span-2">
                    <dt className="text-muted-foreground text-xs">
                      {tx("Description", "Deskripsi")}
                    </dt>
                    <dd className="whitespace-pre-wrap">
                      {detailItem.description}
                    </dd>
                  </div>
                ) : null}
                {detailItem.conversions.length > 0 ? (
                  <div className="col-span-2">
                    <dt className="text-muted-foreground text-xs">
                      {tx("Conversions", "Konversi")}
                    </dt>
                    <dd className="space-y-1">
                      {detailItem.conversions.map((c) => (
                        <div key={c.unit} className="font-mono text-xs">
                          1 {unitLabel(c.unit)} = {c.factorToBase}{" "}
                          {unitLabel(detailItem.unit)}
                          {c.sellPrice != null && c.sellPrice > 0
                            ? ` · @${c.sellPrice}`
                            : ""}
                          {c.barcode ? ` · ${c.barcode}` : ""}
                        </div>
                      ))}
                    </dd>
                  </div>
                ) : null}
              </dl>
              <div className="flex flex-wrap gap-2">
                <StatusBadge status={detailItem.status} />
                {detailItem.showOnPublic ? (
                  <Badge variant="outline" className="gap-1 px-1.5">
                    <GlobeIcon className="size-3.5 text-primary" />
                    Publik
                  </Badge>
                ) : null}
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDetailItem(null)}
            >
              Tutup
            </Button>
            {detailItem ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => openLabelPrint(detailItem)}
              >
                <PrinterIcon />
                {tx("Print label", "Cetak label")}
              </Button>
            ) : null}
            {detailItem ? (
              <Button
                type="button"
                onClick={() => {
                  const item = detailItem
                  setDetailItem(null)
                  openEdit(item)
                }}
              >
                Edit Item
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={adjustOpen}
        onOpenChange={(open) => {
          setAdjustOpen(open)
          if (!open) setAdjustItem(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <PackageIcon className="size-4 text-muted-foreground" />
              Sesuaikan stok
            </DialogTitle>
            <DialogDescription>
              {adjustItem
                ? `${adjustItem.name} · saat ini ${adjustItem.quantity} ${adjustItem.unit}`
                : "Ubah qty stok di tangan."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onConfirmAdjust}>
            <div className="grid gap-2">
              <Label htmlFor="inv-adjust-delta">
                Penyesuaian (+ tambah / − kurangi)
              </Label>
              <Input
                id="inv-adjust-delta"
                type="number"
                inputMode="numeric"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                placeholder="e.g. 12 or -3"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAdjustOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit">Terapkan</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open)
          if (!open) {
            setImportPreview(null)
            setImportFileText(null)
            setImportBusy(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileUpIcon className="size-4 text-muted-foreground" />
              {tx("Import inventory", "Impor persediaan")}
            </DialogTitle>
            <DialogDescription>
              {tx(
                "CSV or XLSX: sku, name, category, quantity, sell_price, unit, barcode, brand, description, hpp, conversion_*. Legacy ERP exports (1 row per UOM) are auto-detected.",
                "CSV atau XLSX: sku, name, category, quantity, sell_price, unit, barcode, brand, description, hpp, conversion_*. Export ERP lama (1 baris per UOM) terdeteksi otomatis.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void onDownloadTemplate()}
              >
                <DownloadIcon data-icon="inline-start" />
                {tx("Download template", "Unduh template")}
              </Button>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inv-import-file">
                {tx("CSV / XLSX file", "File CSV / XLSX")}
              </Label>
              <Input
                id="inv-import-file"
                type="file"
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={importBusy}
                onChange={(e) => {
                  void onImportFileChange(e.target.files?.[0] ?? null)
                  e.target.value = ""
                }}
              />
            </div>
            <div className="grid gap-2">
              <Label>{tx("If SKU already exists", "Jika SKU sudah ada")}</Label>
              <Select
                value={importMode}
                onValueChange={(value) =>
                  setImportMode(value as InventoryImportMode)
                }
                disabled={importBusy}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="update">
                    {tx("Update existing rows", "Perbarui baris yang ada")}
                  </SelectItem>
                  <SelectItem value="skip">
                    {tx("Skip existing SKUs", "Lewati SKU yang sudah ada")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            {importPreview ? (
              <div className="bg-muted/40 space-y-2 rounded-lg border p-3 text-sm">
                <p className="font-medium">{importPreview.fileName}</p>
                <p className="text-muted-foreground">
                  {tx(
                    `${importPreview.draftCount} product(s) ready`,
                    `${importPreview.draftCount} produk siap diimpor`,
                  )}
                  {importPreview.legacyFormat
                    ? tx(" · legacy UOM format", " · format UOM lama")
                    : ""}
                </p>
                {importPreview.parseErrors.length > 0 ? (
                  <ul className="text-destructive list-inside list-disc text-xs">
                    {importPreview.parseErrors.map((err) => (
                      <li key={`${err.line}-${err.message}`}>
                        {err.line > 0
                          ? tx(
                              `Line ${err.line}: ${err.message}`,
                              `Baris ${err.line}: ${err.message}`,
                            )
                          : err.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={importBusy}
              onClick={() => setImportOpen(false)}
            >
              {tx("Cancel", "Batal")}
            </Button>
            <Button
              type="button"
              disabled={
                importBusy ||
                !importFileText ||
                (importPreview?.draftCount ?? 0) === 0
              }
              onClick={onConfirmImport}
            >
              {importBusy
                ? tx("Importing…", "Mengimpor…")
                : tx("Import", "Impor")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ItemBarcodeLabelDialog
        open={labelDialogOpen}
        onOpenChange={setLabelDialogOpen}
        lines={labelLines}
        title={tx("Print barcode labels", "Cetak label barcode")}
        description={tx(
          "Default qty = 1. Change qty before printing. Uses the OS print dialog (Blueprint BP-TR110).",
          "Qty default = 1. Ubah qty sebelum cetak. Memakai dialog print OS (Blueprint BP-TR110).",
        )}
      />
    </div>
  )
}
