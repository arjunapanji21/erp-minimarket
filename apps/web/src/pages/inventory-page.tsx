"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import { ConfirmDialog } from "@/components/confirm-dialog"
import {
  AlertTriangleIcon,
  ArchiveIcon,
  CheckCircle2Icon,
  DownloadIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  FileUpIcon,
  GlobeIcon,
  ImagePlusIcon,
  PackageIcon,
  PackageXIcon,
  PlusIcon,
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
import { Badge } from "@starter/ui/badge"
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
  INVENTORY_CATEGORIES,
  INVENTORY_CSV_HEADERS,
  INVENTORY_STATUSES,
  INVENTORY_UPDATED_EVENT,
  inventoryCsvTemplateText,
  inventoryToCsvRows,
  loadInventory,
  normalizeConversions,
  parseInventoryCsv,
  persistInventory,
  primaryImage,
  processImageFile,
  statusLabel,
  type InventoryCategory,
  type InventoryImportMode,
  type InventoryItem,
  type InventoryStatus,
  type InventoryUnitConversion,
} from "@/lib/inventory-store"
import { UnitCombobox } from "@/components/unit-combobox"
import { recordAudit } from "@/lib/audit-store"
import { recordStockAdjustments } from "@/lib/movement-store"
import { quantityAdjustmentLines } from "@/lib/stock-adjustment"
import { pushNotification } from "@/lib/notifications-inbox"
import { normalizeUnitCode, unitLabel } from "@/lib/unit-master-store"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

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
}

type ItemFormState = {
  name: string
  sku: string
  category: InventoryCategory
  quantity: string
  sellPrice: string
  unit: string
  conversions: ConversionFormRow[]
  lowStockThreshold: string
  status: InventoryStatus
  images: string[]
  showOnPublic: boolean
}

const EMPTY_FORM: ItemFormState = {
  name: "",
  sku: "",
  category: "supplies",
  quantity: "0",
  sellPrice: "0",
  unit: "pcs",
  conversions: [],
  lowStockThreshold: "5",
  status: "in_stock",
  images: [],
  showOnPublic: false,
}

function conversionsFromItem(item: InventoryItem): ConversionFormRow[] {
  return item.conversions.map((c) => ({
    unit: c.unit,
    factorToBase: String(c.factorToBase),
    sellPrice: c.sellPrice != null && c.sellPrice > 0 ? String(c.sellPrice) : "",
  }))
}

function parseConversionsForm(
  rows: ConversionFormRow[],
  baseUnit: string,
): InventoryUnitConversion[] {
  return normalizeConversions(
    rows.map((row) => ({
      unit: row.unit,
      factorToBase: Number(row.factorToBase),
      sellPrice: row.sellPrice.trim() === "" ? undefined : Number(row.sellPrice),
    })),
    baseUnit,
  )
}

export function InventoryPage() {
  const tx = useTx()
  const [items, setItems] = useState<InventoryItem[]>([])
  const [query, setQuery] = useState("")
  const [categoryFilters, setCategoryFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [stockFilters, setStockFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ItemFormState>(EMPTY_FORM)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [adjustItem, setAdjustItem] = useState<InventoryItem | null>(null)
  const [adjustDelta, setAdjustDelta] = useState("0")
  const [imageUrlDraft, setImageUrlDraft] = useState("")
  const [detailItem, setDetailItem] = useState<InventoryItem | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState<InventoryImportMode>("update")
  const [importBusy, setImportBusy] = useState(false)
  const [importPreview, setImportPreview] = useState<{
    fileName: string
    draftCount: number
    parseErrors: Array<{ line: number; message: string }>
  } | null>(null)
  const [importFileText, setImportFileText] = useState<string | null>(null)

  useEffect(() => {
    const sync = () => setItems(loadInventory())
    sync()
    window.addEventListener(INVENTORY_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(INVENTORY_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        categoryLabel(item.category).toLowerCase().includes(q),
    )
  }, [items, query])

  const categoryFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.category),
    [queryFiltered],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.status),
    [queryFiltered],
  )

  const stockFacets = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of queryFiltered) {
      const key =
        item.status === "low_stock" || item.status === "out_of_stock"
          ? "attention"
          : "healthy"
      map.set(key, (map.get(key) ?? 0) + 1)
    }
    return map
  }, [queryFiltered])

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (
          categoryFilters.length > 0 &&
          !categoryFilters.includes(item.category)
        ) {
          return false
        }
        if (
          statusFilters.length > 0 &&
          !statusFilters.includes(item.status)
        ) {
          return false
        }
        if (stockFilters.length > 0) {
          const attention =
            item.status === "low_stock" || item.status === "out_of_stock"
          const matchesAttention =
            stockFilters.includes("attention") && attention
          const matchesHealthy =
            stockFilters.includes("healthy") && !attention
          if (!matchesAttention && !matchesHealthy) return false
        }
        return true
      }),
    [queryFiltered, categoryFilters, statusFilters, stockFilters],
  )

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
    return {
      total: items.length,
      low: items.filter((item) => item.status === "low_stock").length,
      out: items.filter((item) => item.status === "out_of_stock").length,
    }
  }, [items])

  function updateItems(next: InventoryItem[]) {
    setItems(next)
    if (!persistInventory(next)) {
      toast.error(
        tx(
          "Storage is full — picture may be too large. Try a smaller image or remove some pictures.",
          "Penyimpanan penuh — gambar mungkin terlalu besar. Coba gambar lebih kecil atau hapus beberapa gambar.",
        ),
      )
    }
  }

  function resetForm() {
    setForm(EMPTY_FORM)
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
    setForm({
      name: item.name,
      sku: item.sku,
      category: item.category,
      quantity: String(item.quantity),
      sellPrice: String(item.sellPrice ?? 0),
      unit: item.unit,
      conversions: conversionsFromItem(item),
      lowStockThreshold: String(item.lowStockThreshold),
      status: item.status,
      images: [...item.images],
      showOnPublic: item.showOnPublic,
    })
    setSheetOpen(true)
  }

  function openAdjust(item: InventoryItem) {
    setAdjustItem(item)
    setAdjustDelta("0")
    setAdjustOpen(true)
  }

  function onSaveItem(event: FormEvent) {
    event.preventDefault()
    if (!form.name.trim()) {
      toast.error(tx("Name is required", "Nama wajib diisi"))
      return
    }
    if (!form.sku.trim()) {
      toast.error(tx("SKU is required", "SKU wajib diisi"))
      return
    }

    const quantity = Math.max(0, Math.floor(Number(form.quantity) || 0))
    const lowStockThreshold = Math.max(
      0,
      Math.floor(Number(form.lowStockThreshold) || 0),
    )
    const unit = normalizeUnitCode(form.unit, "pcs")
    const conversions = parseConversionsForm(
      form.conversions.map((row) => ({
        ...row,
        unit: normalizeUnitCode(row.unit, ""),
      })),
      unit,
    )
    const sku = form.sku.trim().toUpperCase()
    const duplicate = items.some(
      (item) =>
        item.sku.toUpperCase() === sku && item.id !== editingId,
    )
    if (duplicate) {
      toast.error(tx("SKU already exists", "SKU sudah terdaftar"))
      return
    }

    if (editingId) {
      const nextItems = items.map((item) =>
          item.id === editingId
            ? {
                ...item,
                name: form.name.trim(),
                sku,
                category: form.category,
                quantity,
                sellPrice: Math.max(0, Number(form.sellPrice) || 0),
                unit,
                conversions,
                lowStockThreshold,
                images: form.images,
                imageUrl: form.images[0] ?? "",
                showOnPublic: form.showOnPublic,
                status: deriveInventoryStatus(
                  quantity,
                  lowStockThreshold,
                  form.status === "archived" ? "archived" : undefined,
                ),
                updatedAt: businessDate(new Date()),
              }
            : item,
      )
      updateItems(nextItems)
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
        category: form.category,
        quantity,
        sellPrice: Math.max(0, Number(form.sellPrice) || 0),
        unit,
        conversions,
        lowStockThreshold,
        status: form.status === "archived" ? "archived" : undefined,
        images: form.images,
        showOnPublic: form.showOnPublic,
      })
      updateItems([item, ...items])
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
    updateItems(items.filter((item) => item.id !== id))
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
    updateItems(items.filter((item) => !idSet.has(item.id)))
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

  function onExportCsv() {
    const stamp = businessDate(new Date())
    downloadCsv(
      `inventory-master-${stamp}.csv`,
      [...INVENTORY_CSV_HEADERS],
      inventoryToCsvRows(items),
      { title: tx("Inventory master", "Master inventaris") },
    )
    toast.success(
      tx(
        `${items.length} item diekspor`,
        `Diekspor ${items.length} item`,
      ),
    )
    recordAudit({
      action: "export",
      module: "Inventory & Warehouse",
      entity: "Item Master",
      details: `Exported ${items.length} inventory items to CSV.`,
      metadata: { format: "csv", rows: items.length },
    })
  }

  function onDownloadTemplate() {
    const blob = new Blob([`\uFEFF${inventoryCsvTemplateText()}`], {
      type: "text/csv;charset=utf-8",
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "inventory-import-template.csv"
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  async function onImportFileChange(file: File | null) {
    setImportPreview(null)
    setImportFileText(null)
    if (!file) return
    if (!/\.csv$/i.test(file.name) && file.type && !file.type.includes("csv")) {
      toast.error(tx("Please choose a .csv file", "Pilih file .csv"))
      return
    }
    try {
      const text = await file.text()
      const parsed = parseInventoryCsv(text)
      setImportFileText(text)
      setImportPreview({
        fileName: file.name,
        draftCount: parsed.drafts.length,
        parseErrors: parsed.errors.slice(0, 8),
      })
      if (parsed.drafts.length === 0 && parsed.errors.length > 0) {
        toast.error(parsed.errors[0]?.message ?? "CSV tidak valid")
      }
    } catch {
      toast.error(tx("Could not read file", "Gagal membaca file"))
    }
  }

  function onConfirmImport() {
    if (!importFileText) {
      toast.error(tx("Choose a CSV file first", "Pilih file CSV dulu"))
      return
    }
    setImportBusy(true)
    try {
      const parsed = parseInventoryCsv(importFileText)
      if (parsed.drafts.length === 0) {
        toast.error(
          tx("No valid rows to import", "Tidak ada baris valid untuk diimpor"),
        )
        return
      }
      const result = applyInventoryImport(items, parsed.drafts, importMode)
      if (!persistInventory(result.items)) {
        toast.error(
          tx(
            "Storage full — import could not be saved.",
            "Penyimpanan penuh — impor tidak bisa disimpan.",
          ),
        )
        return
      }
      setItems(result.items)
      // E06: SKU yang diperbarui dengan qty berbeda → mutasi penyesuaian.
      recordStockAdjustments({
        refNumber: "ADJ-IMPORT",
        notes: tx("CSV import quantity update", "Impor CSV memperbarui qty"),
        lines: quantityAdjustmentLines(items, result.items),
      })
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
        details: `Imported CSV: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped.`,
        metadata: {
          created: result.created,
          updated: result.updated,
          skipped: result.skipped,
          mode: importMode,
        },
      })
      pushNotification({
        title: tx("Inventory import finished", "Impor inventaris selesai"),
        body: parts.join(" · ") || tx("CSV applied.", "CSV diterapkan."),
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
    )
    // E06: kirim delta ke master sebagai mutasi penyesuaian (qty snapshot diabaikan server).
    recordStockAdjustments({
      refNumber: `ADJ-${adjustItem.sku}`,
      notes: tx("Manual stock adjustment", "Penyesuaian stok manual"),
      lines: [{ itemId: adjustItem.id, sku: adjustItem.sku, name: adjustItem.name, unit: adjustItem.unit, quantity: delta }],
    })
    setAdjustOpen(false)
    setAdjustItem(null)
    toast.success(
      delta > 0
        ? `Ditambah ${delta} ${adjustItem.unit}`
        : `Dikurangi ${Math.abs(delta)} ${adjustItem.unit}`,
    )
  }

  const rowActions = useLatestHandlers({ onDelete })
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
                <span className="truncate font-medium">{row.original.name}</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {row.original.sku}
                </span>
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

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{tx("Inventory", "Inventaris")}</h2>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Manage SKUs, stock levels, and low-stock alerts offline. Synced to the master database when online. Import/export via CSV.",
              "Kelola SKU, tingkat stok, dan peringatan stok menipis secara offline. Disinkronkan ke database master saat online. Impor/ekspor lewat CSV.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{counts.total} SKU</Badge>
          <Badge variant={counts.low > 0 ? "destructive" : "outline"}>
            {counts.low} {tx("low", "menipis")}
          </Badge>
          <Badge variant="outline">{counts.out} {tx("out", "habis")}</Badge>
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
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onExportCsv}
            disabled={items.length === 0}
          >
            <DownloadIcon data-icon="inline-start" />
            {tx("Export", "Ekspor")}
          </Button>
        </div>
      </div>

      <ResourceDataTable
        data={filtered}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder={tx("Search name, SKU, or category", "Cari nama, SKU, atau kategori")}
        batchEntityName="item"
        onBatchDelete={onBulkDelete}
        addLabel={tx("Add item", "Tambah Item")}
        onAddClick={openCreate}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title={tx("Category", "Kategori")}
              options={INVENTORY_CATEGORIES}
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

      {items.length === 0 && !isFiltered ? (
        <p className="text-muted-foreground -mt-2 text-center text-sm">
          {tx(
            "No products yet — add one manually or import a CSV (use the template).",
            "Belum ada produk — tambah manual atau impor CSV (pakai template).",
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
            : tx("Add a product SKU to the local inventory list.", "Tambahkan SKU produk ke daftar inventaris lokal.")
        }
        footer={
          <CreateSheetSubmit form="inventory-item-form">
            <PlusIcon />
            {editingId ? tx("Save changes", "Simpan Perubahan") : tx("Add item", "Tambah Item")}
          </CreateSheetSubmit>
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
          <div className="grid gap-2">
            <Label>{tx("Category", "Kategori")}</Label>
            <Select
              value={form.category}
              onValueChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  category: value as InventoryCategory,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder={tx("Category", "Kategori")} />
              </SelectTrigger>
              <SelectContent>
                {INVENTORY_CATEGORIES.map((category) => (
                  <SelectItem key={category.value} value={category.value}>
                    {category.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
          <div className="grid gap-2">
            <Label htmlFor="inv-sell-price">
              {tx("Sell price per base unit (POS)", "Harga jual per satuan dasar (POS)")}
            </Label>
            <Input
              id="inv-sell-price"
              type="number"
              min={0}
              inputMode="decimal"
              value={form.sellPrice}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, sellPrice: e.target.value }))
              }
            />
            <p className="text-muted-foreground text-xs">
              {tx(
                "Price for 1 base unit at POS. Set 0 to keep this item off POS. Alternate units can override price below.",
                "Harga untuk 1 satuan dasar di POS. Isi 0 agar item tidak dijual di POS. Satuan alternatif bisa override harga di bawah.",
              )}
            </p>
          </div>
          <div className="grid gap-2 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label>{tx("Unit conversions", "Konversi satuan")}</Label>
                <p className="text-muted-foreground text-xs">
                  {tx(
                    "e.g. 1 dus = 24 pcs. Stock stays in the base unit.",
                    "Mis. 1 dus = 24 pcs. Stok tetap dalam satuan dasar.",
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
                      { unit: "", factorToBase: "", sellPrice: "" },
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
              <ul className="flex flex-col gap-2">
                {form.conversions.map((row, index) => (
                  <li
                    key={index}
                    className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2"
                  >
                    <div className="grid gap-1">
                      <Label className="text-xs">{tx("Unit", "Satuan")}</Label>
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
                      <Input
                        type="number"
                        min={0}
                        inputMode="decimal"
                        value={row.sellPrice}
                        placeholder={tx("auto", "otomatis")}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            conversions: prev.conversions.map((c, i) =>
                              i === index
                                ? { ...c, sellPrice: e.target.value }
                                : c,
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
                          conversions: prev.conversions.filter((_, i) => i !== index),
                        }))
                      }
                    >
                      <Trash2Icon />
                    </Button>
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
              {tx("Import inventory CSV", "Impor inventaris CSV")}
            </DialogTitle>
            <DialogDescription>
              {tx(
                "Upload a CSV with sku, name, category, quantity, sell_price, unit, low_stock_threshold, show_on_public, status. Existing SKUs follow the mode below.",
                "Unggah CSV berisi sku, name, category, quantity, sell_price, unit, low_stock_threshold, show_on_public, status. SKU yang sudah ada mengikuti mode di bawah.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onDownloadTemplate}
              >
                <DownloadIcon data-icon="inline-start" />
                {tx("Download template", "Unduh template")}
              </Button>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inv-import-file">
                {tx("CSV file", "File CSV")}
              </Label>
              <Input
                id="inv-import-file"
                type="file"
                accept=".csv,text/csv"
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
                    `${importPreview.draftCount} valid row(s) ready`,
                    `${importPreview.draftCount} baris valid siap diimpor`,
                  )}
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
    </div>
  )
}
