"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  Building2Icon,
  CalculatorIcon,
  CheckCircle2Icon,
  EllipsisVerticalIcon,
  LayersIcon,
  PackageMinusIcon,
  PlusIcon,
  TagsIcon,
  Trash2Icon,
  WalletIcon,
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
import { ShellMainContent } from "@/components/shell-main-content"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import {
  addFaCategory,
  assetStatusLabel,
  bookValue,
  buildAssetRows,
  defaultDepreciationPeriod,
  deleteDepreciationRun,
  deleteFaAsset,
  deleteFaCategory,
  disposeFaAsset,
  FA_ASSET_STATUSES,
  formatFaMoney,
  loadFixedAssetsStore,
  nextAssetCode,
  periodEndDate,
  persistFixedAssetsStore,
  previewDepreciationRun,
  runMonthlyDepreciation,
  sortRunsNewestFirst,
  summarizeFixedAssets,
  updateFaCategory,
  upsertFaAsset,
  type FaAsset,
  type FaAssetRow,
  type FaAssetStatus,
  type FaCategory,
  type FaDepreciationRun,
  type FaStore,
} from "@/lib/fixed-assets-store"
import {
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney,
  loadCurrencySettings,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const assetColumnHelper = createResourceColumnHelper<FaAssetRow>()
const runColumnHelper = createResourceColumnHelper<FaDepreciationRun>()

type AssetFormState = {
  code: string
  name: string
  categoryId: string
  acquisitionDate: string
  acquisitionCost: string
  usefulLifeMonths: string
  salvageValue: string
  notes: string
}

function emptyAssetForm(code = "", categoryId = ""): AssetFormState {
  return {
    code,
    name: "",
    categoryId,
    acquisitionDate: businessDate(new Date()),
    acquisitionCost: "",
    usefulLifeMonths: "60",
    salvageValue: "0",
    notes: "",
  }
}

type CategoryFormState = {
  name: string
  defaultUsefulLifeMonths: string
}

const EMPTY_CATEGORY_FORM: CategoryFormState = {
  name: "",
  defaultUsefulLifeMonths: "60",
}

type DisposeFormState = {
  assetId: string
  disposedAt: string
  disposalProceeds: string
  notes: string
}

function emptyDisposeForm(assetId = ""): DisposeFormState {
  return {
    assetId,
    disposedAt: businessDate(new Date()),
    disposalProceeds: "",
    notes: "",
  }
}

type DepRunFormState = {
  period: string
  runDate: string
}

function AssetStatusBadge({ status }: { status: FaAssetStatus }) {
  if (status === "active") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {assetStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
    >
      <PackageMinusIcon className="size-3.5" />
      {assetStatusLabel(status)}
    </Badge>
  )
}

export function FixedAssetsPage() {
  const [store, setStore] = useState<FaStore>({
    categories: [],
    assets: [],
    depreciationRuns: [],
  })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [activeTab, setActiveTab] = useState("assets")

  const [assetQuery, setAssetQuery] = useState("")
  const [assetStatusFilters, setAssetStatusFilters] = useState<string[]>([])
  const [assetCategoryFilters, setAssetCategoryFilters] = useState<string[]>(
    [],
  )
  const [runQuery, setRunQuery] = useState("")

  const [assetSheetOpen, setAssetSheetOpen] = useState(false)
  const [editingAssetId, setEditingAssetId] = useState<string | null>(null)
  const [assetForm, setAssetForm] = useState<AssetFormState>(() =>
    emptyAssetForm(),
  )

  const [categorySheetOpen, setCategorySheetOpen] = useState(false)
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(
    null,
  )
  const [categoryForm, setCategoryForm] =
    useState<CategoryFormState>(EMPTY_CATEGORY_FORM)

  const [disposeOpen, setDisposeOpen] = useState(false)
  const [disposeForm, setDisposeForm] = useState<DisposeFormState>(
    emptyDisposeForm(),
  )

  const [depRunOpen, setDepRunOpen] = useState(false)
  const [depRunForm, setDepRunForm] = useState<DepRunFormState>({
    period: "",
    runDate: "",
  })

  useEffect(() => {
    const loaded = loadFixedAssetsStore()
    setStore(loaded)
    setCurrencySettings(loadCurrencySettings())
    const period = defaultDepreciationPeriod(loaded.depreciationRuns)
    setDepRunForm({
      period,
      runDate: periodEndDate(period),
    })
  }, [])

  useEffect(() => {
    const refresh = () => setCurrencySettings(loadCurrencySettings())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refresh()
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refresh)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refresh)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const categoryById = useMemo(() => {
    const map = new Map<string, FaCategory>()
    for (const category of store.categories) map.set(category.id, category)
    return map
  }, [store.categories])

  const assetById = useMemo(() => {
    const map = new Map<string, FaAsset>()
    for (const asset of store.assets) map.set(asset.id, asset)
    return map
  }, [store.assets])

  const summary = useMemo(
    () => summarizeFixedAssets(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const assetRows = useMemo(
    () => buildAssetRows(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const categoryFilterOptions = useMemo(
    () =>
      store.categories.map((category) => ({
        label: category.name,
        value: category.id,
      })),
    [store.categories],
  )

  const assetQueryFiltered = useMemo(() => {
    const q = assetQuery.trim().toLowerCase()
    if (!q) return assetRows
    return assetRows.filter(
      (asset) =>
        asset.code.toLowerCase().includes(q) ||
        asset.name.toLowerCase().includes(q) ||
        asset.categoryName.toLowerCase().includes(q) ||
        (asset.notes?.toLowerCase().includes(q) ?? false),
    )
  }, [assetRows, assetQuery])

  const assetStatusFacets = useMemo(
    () =>
      computeFacetCounts(assetQueryFiltered, (asset) => asset.status),
    [assetQueryFiltered],
  )

  const assetCategoryFacets = useMemo(
    () =>
      computeFacetCounts(assetQueryFiltered, (asset) => asset.categoryId),
    [assetQueryFiltered],
  )

  const filteredAssets = useMemo(
    () =>
      assetQueryFiltered.filter((asset) => {
        if (
          assetStatusFilters.length > 0 &&
          !assetStatusFilters.includes(asset.status)
        ) {
          return false
        }
        if (
          assetCategoryFilters.length > 0 &&
          !assetCategoryFilters.includes(asset.categoryId)
        ) {
          return false
        }
        return true
      }),
    [assetQueryFiltered, assetStatusFilters, assetCategoryFilters],
  )

  const assetsFiltered =
    assetQuery.trim().length > 0 ||
    assetStatusFilters.length > 0 ||
    assetCategoryFilters.length > 0

  const runBase = useMemo(
    () => sortRunsNewestFirst(store.depreciationRuns),
    [store.depreciationRuns],
  )

  const filteredRuns = useMemo(() => {
    const q = runQuery.trim().toLowerCase()
    if (!q) return runBase
    return runBase.filter((run) => {
      const lineHit = run.lines.some((line) => {
        const asset = assetById.get(line.assetId)
        return (
          asset?.code.toLowerCase().includes(q) ||
          asset?.name.toLowerCase().includes(q)
        )
      })
      return (
        run.period.toLowerCase().includes(q) ||
        run.runDate.toLowerCase().includes(q) ||
        lineHit
      )
    })
  }, [runBase, runQuery, assetById])

  const depPreview = useMemo(() => {
    if (!depRunForm.period || !/^\d{4}-\d{2}$/.test(depRunForm.period)) {
      return null
    }
    return previewDepreciationRun(
      store,
      depRunForm.period,
      currencySettings.code,
    )
  }, [store, depRunForm.period, currencySettings.code])

  function commitStore(next: FaStore) {
    setStore(next)
    persistFixedAssetsStore(next)
  }

  function resetAssetForm() {
    const defaultCategory = store.categories[0]?.id ?? ""
    setAssetForm(emptyAssetForm(nextAssetCode(store.assets), defaultCategory))
    setEditingAssetId(null)
  }

  function onAssetSheetOpenChange(open: boolean) {
    setAssetSheetOpen(open)
    if (!open) resetAssetForm()
  }

  function openCreateAsset() {
    const defaultCategory = store.categories[0]
    setEditingAssetId(null)
    setAssetForm({
      ...emptyAssetForm(nextAssetCode(store.assets), defaultCategory?.id ?? ""),
      usefulLifeMonths: String(
        defaultCategory?.defaultUsefulLifeMonths ?? 60,
      ),
    })
    setAssetSheetOpen(true)
  }

  function openEditAsset(asset: FaAsset) {
    if (asset.status === "disposed") {
      toast.error("Aset yang sudah dilepas tidak bisa diubah")
      return
    }
    setEditingAssetId(asset.id)
    setAssetForm({
      code: asset.code,
      name: asset.name,
      categoryId: asset.categoryId,
      acquisitionDate: asset.acquisitionDate,
      acquisitionCost: String(asset.acquisitionCost),
      usefulLifeMonths: String(asset.usefulLifeMonths),
      salvageValue: String(asset.salvageValue),
      notes: asset.notes ?? "",
    })
    setAssetSheetOpen(true)
  }

  function onCategoryChange(categoryId: string) {
    const category = categoryById.get(categoryId)
    setAssetForm((prev) => ({
      ...prev,
      categoryId,
      usefulLifeMonths:
        !editingAssetId && category
          ? String(category.defaultUsefulLifeMonths)
          : prev.usefulLifeMonths,
    }))
  }

  function onSaveAsset(event: FormEvent) {
    event.preventDefault()
    const result = upsertFaAsset(store, {
      id: editingAssetId ?? undefined,
      code: assetForm.code,
      name: assetForm.name,
      categoryId: assetForm.categoryId,
      acquisitionDate: assetForm.acquisitionDate,
      acquisitionCost: Number(assetForm.acquisitionCost) || 0,
      usefulLifeMonths: Number(assetForm.usefulLifeMonths) || 0,
      salvageValue: Number(assetForm.salvageValue) || 0,
      notes: assetForm.notes,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(editingAssetId ? "Asset updated" : "Aset ditambahkan")
    setAssetSheetOpen(false)
    resetAssetForm()
  }

  function onDeleteAsset(id: string) {
    const result = deleteFaAsset(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Asset deleted")
  }

  function onBulkDeleteAssets(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteFaAsset(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    if (deleted === 0) {
      toast.error("Tidak ada aset yang bisa dihapus — lepaskan aset yang punya riwayat")
      return
    }
    commitStore(next)
    toast.success(
      deleted === 1 ? "Asset deleted" : `${deleted} assets deleted`,
    )
  }

  function openDispose(asset: FaAsset) {
    if (asset.status === "disposed") {
      toast.error("Aset sudah dilepas")
      return
    }
    setDisposeForm({
      ...emptyDisposeForm(asset.id),
      notes: asset.notes ?? "",
    })
    setDisposeOpen(true)
  }

  function onDisposeAsset(event: FormEvent) {
    event.preventDefault()
    const result = disposeFaAsset(store, {
      id: disposeForm.assetId,
      disposedAt: disposeForm.disposedAt,
      disposalProceeds: Number(disposeForm.disposalProceeds) || 0,
      notes: disposeForm.notes,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Aset dilepas")
    setDisposeOpen(false)
    setDisposeForm(emptyDisposeForm())
  }

  function resetCategoryForm() {
    setCategoryForm(EMPTY_CATEGORY_FORM)
    setEditingCategoryId(null)
  }

  function onCategorySheetOpenChange(open: boolean) {
    setCategorySheetOpen(open)
    if (!open) resetCategoryForm()
  }

  function openCreateCategory() {
    resetCategoryForm()
    setCategorySheetOpen(true)
  }

  function openEditCategory(category: FaCategory) {
    setEditingCategoryId(category.id)
    setCategoryForm({
      name: category.name,
      defaultUsefulLifeMonths: String(category.defaultUsefulLifeMonths),
    })
    setCategorySheetOpen(true)
  }

  function onSaveCategory(event: FormEvent) {
    event.preventDefault()
    if (editingCategoryId) {
      const result = updateFaCategory(store, editingCategoryId, {
        name: categoryForm.name,
        defaultUsefulLifeMonths:
          Number(categoryForm.defaultUsefulLifeMonths) || 60,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Kategori diperbarui")
    } else {
      const result = addFaCategory(store, {
        name: categoryForm.name,
        defaultUsefulLifeMonths:
          Number(categoryForm.defaultUsefulLifeMonths) || 60,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Kategori ditambahkan")
    }
    setCategorySheetOpen(false)
    resetCategoryForm()
  }

  function onDeleteCategory(id: string) {
    const result = deleteFaCategory(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Kategori dihapus")
  }

  function openDepRun() {
    const period = defaultDepreciationPeriod(store.depreciationRuns)
    setDepRunForm({
      period,
      runDate: periodEndDate(period),
    })
    setDepRunOpen(true)
  }

  function onRunDepreciation(event: FormEvent) {
    event.preventDefault()
    const result = runMonthlyDepreciation(store, {
      period: depRunForm.period,
      runDate: depRunForm.runDate,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(`Penyusutan dicatat untuk ${depRunForm.period}`)
    setDepRunOpen(false)
    setActiveTab("movements")
  }

  function onDeleteRun(id: string) {
    const result = deleteDepreciationRun(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Penyusutan dibatalkan")
  }

  const disposeAsset = disposeForm.assetId
    ? assetById.get(disposeForm.assetId)
    : undefined

  const rowActions2 = useLatestHandlers({ onDeleteAsset })
  const assetColumns = useMemo(
    () =>
      assetColumnHelper.columns([
        ...resourceBaseColumns<FaAssetRow>(),
        assetColumnHelper.accessor("code", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kode" />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">
              {row.original.code}
            </span>
          ),
          enableHiding: false,
        }),
        assetColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Aset" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="flex min-w-0 flex-col gap-0.5 text-left"
              onClick={() => {
                if (row.original.status === "active") {
                  openEditAsset(row.original)
                }
              }}
            >
              <span className="font-medium hover:underline">
                {row.original.name}
              </span>
              {row.original.notes ? (
                <span className="truncate text-xs text-muted-foreground">
                  {row.original.notes}
                </span>
              ) : null}
            </button>
          ),
        }),
        assetColumnHelper.accessor("categoryName", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kategori" />
          ),
          cell: ({ row }) => (
            <Badge variant="secondary" className="px-1.5">
              {row.original.categoryName}
            </Badge>
          ),
        }),
        assetColumnHelper.accessor("acquisitionDate", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Diperoleh" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.acquisitionDate)}
            </span>
          ),
        }),
        assetColumnHelper.accessor("acquisitionCost", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Harga perolehan" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">
              {formatFaMoney(
                row.original.acquisitionCost,
                currencySettings.code,
              )}
            </span>
          ),
        }),
        assetColumnHelper.accessor("usefulLifeMonths", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Umur" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.usefulLifeMonths} mo
            </span>
          ),
        }),
        assetColumnHelper.accessor("salvageValue", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Nilai sisa" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatFaMoney(row.original.salvageValue, currencySettings.code)}
            </span>
          ),
        }),
        assetColumnHelper.accessor("accumDepreciation", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Accum. dep." />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">
              {formatFaMoney(
                row.original.accumDepreciation,
                currencySettings.code,
              )}
            </span>
          ),
        }),
        assetColumnHelper.accessor("bookValue", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Nilai buku" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatFaMoney(row.original.bookValue, currencySettings.code)}
            </span>
          ),
        }),
        assetColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <AssetStatusBadge status={row.original.status} />
          ),
        }),
        assetColumnHelper.display({
          id: "actions",
          header: () => <span className="sr-only">Aksi</span>,
          cell: ({ row }) => {
            const asset = row.original
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 data-[state=open]:bg-muted"
                  >
                    <EllipsisVerticalIcon />
                    <span className="sr-only">Buka menu</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  {asset.status === "active" ? (
                    <>
                      <DropdownMenuItem onClick={() => openEditAsset(asset)}>
                        Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => openDispose(asset)}>
                        Lepas
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  ) : null}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => rowActions2.onDeleteAsset(asset.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
          enableSorting: false,
          enableHiding: false,
        }),
      ]),
    [currencySettings.code, store, rowActions2],
  )

  const rowActions = useLatestHandlers({ onDeleteRun })
  const runColumns = useMemo(
    () =>
      runColumnHelper.columns([
        ...resourceBaseColumns<FaDepreciationRun>(),
        runColumnHelper.accessor("period", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Periode" />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">
              {row.original.period}
            </span>
          ),
          enableHiding: false,
        }),
        runColumnHelper.accessor("runDate", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tanggal proses" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.runDate}
            </span>
          ),
        }),
        runColumnHelper.accessor("lines", {
          id: "assetCount",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Aset" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">{row.original.lines.length}</span>
          ),
          sortFn: (a, b) =>
            a.original.lines.length - b.original.lines.length,
        }),
        runColumnHelper.accessor("totalAmount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Total" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatFaMoney(row.original.totalAmount, currencySettings.code)}
            </span>
          ),
        }),
        runColumnHelper.display({
          id: "detail",
          header: () => (
            <span className="text-muted-foreground">Baris</span>
          ),
          cell: ({ row }) => {
            const names = row.original.lines
              .slice(0, 3)
              .map((line) => assetById.get(line.assetId)?.code ?? "—")
              .join(", ")
            const extra =
              row.original.lines.length > 3
                ? ` +${row.original.lines.length - 3}`
                : ""
            return (
              <span className="text-xs text-muted-foreground">
                {names}
                {extra}
              </span>
            )
          },
        }),
        runColumnHelper.display({
          id: "actions",
          header: () => <span className="sr-only">Aksi</span>,
          cell: ({ row }) => {
            const isNewest = runBase[0]?.id === row.original.id
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 data-[state=open]:bg-muted"
                  >
                    <EllipsisVerticalIcon />
                    <span className="sr-only">Buka menu</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!isNewest}
                    onClick={() => rowActions.onDeleteRun(row.original.id)}
                  >
                    <Trash2Icon />
                    Batalkan proses
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
          enableSorting: false,
          enableHiding: false,
        }),
      ]),
    [currencySettings.code, assetById, runBase, store, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Aset Tetap
              </h2>
              <p className="text-sm text-muted-foreground">
                Asset register and straight-line depreciation — stored offline
                in localStorage.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openCreateCategory()}
              >
                <TagsIcon />
                Kategori
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openDepRun()}
              >
                <CalculatorIcon />
                Proses penyusutan
              </Button>
              <Button size="sm" onClick={() => openCreateAsset()}>
                <PlusIcon />
                Tambah aset
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total harga perolehan
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalCost, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {summary.activeCount} aktif · {summary.currency}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <LayersIcon className="size-3.5" />
                  Accum. depreciation
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.accumDepreciation, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">Garis lurus</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Building2Icon className="size-3.5" />
                  Nilai buku bersih
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.netBookValue, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">Cost − accum. dep.</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <PackageMinusIcon className="size-3.5" />
                  Jumlah aset
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.assetCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  {summary.activeCount} aktif · {summary.disposedCount}{" "}
                  dilepas
                </Badge>
              </CardContent>
            </Card>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="min-w-0 gap-4"
          >
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="assets">
                Aset
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredAssets.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="movements">
                Penyusutan / Mutasi
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredRuns.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="assets" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Daftar aset
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Harga perolehan, umur manfaat, dan nilai buku dalam mata uang toko (
                    {currencySettings.code}).
                  </p>
                </div>
                <ResourceDataTable
                  data={filteredAssets}
                  columns={assetColumns}
                  searchValue={assetQuery}
                  onSearchChange={setAssetQuery}
                  searchPlaceholder="Cari kode, nama, kategori…"
                  batchEntityName="aset"
                  onBatchDelete={onBulkDeleteAssets}
                  addLabel="Tambah aset"
                  onAddClick={openCreateAsset}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={FA_ASSET_STATUSES}
                        value={assetStatusFilters}
                        onValueChange={setAssetStatusFilters}
                        facets={assetStatusFacets}
                      />
                      <DataTableFacetedFilter
                        title="Kategori"
                        options={categoryFilterOptions}
                        value={assetCategoryFilters}
                        onValueChange={setAssetCategoryFilters}
                        facets={assetCategoryFacets}
                      />
                      {assetsFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setAssetQuery("")
                            setAssetStatusFilters([])
                            setAssetCategoryFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="movements" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">
                      Penyusutan / Mutasi
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      Penyusutan garis lurus bulanan. Hanya periode terakhir yang bisa dibatalkan.
                    </p>
                  </div>
                  <Button size="sm" onClick={() => openDepRun()}>
                    <CalculatorIcon />
                    Proses penyusutan
                  </Button>
                </div>
                <ResourceDataTable
                  data={filteredRuns}
                  columns={runColumns}
                  searchValue={runQuery}
                  onSearchChange={setRunQuery}
                  searchPlaceholder="Cari periode, kode aset…"
                  addLabel="Proses penyusutan"
                  onAddClick={openDepRun}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={assetSheetOpen}
        onOpenChange={onAssetSheetOpenChange}
        title={editingAssetId ? "Ubah aset" : "Aset baru"}
        description="Daftarkan aset tetap. Penyusutan memakai metode garis lurus sepanjang umur manfaat."
        footer={
          <CreateSheetSubmit form="fa-asset-form">
            <PlusIcon />
            {editingAssetId ? "Simpan perubahan" : "Tambah aset"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="fa-asset-form"
          className="grid gap-4"
          onSubmit={onSaveAsset}
        >
          <div className="grid gap-2">
            <Label htmlFor="fa-code">Kode</Label>
            <Input
              id="fa-code"
              value={assetForm.code}
              onChange={(event) =>
                setAssetForm((prev) => ({
                  ...prev,
                  code: event.target.value,
                }))
              }
              placeholder="e.g. FA-1007"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fa-name">Nama</Label>
            <Input
              id="fa-name"
              value={assetForm.name}
              onChange={(event) =>
                setAssetForm((prev) => ({
                  ...prev,
                  name: event.target.value,
                }))
              }
              placeholder="mis. Mobil Boks"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label>Kategori</Label>
            <Select
              value={assetForm.categoryId}
              onValueChange={onCategoryChange}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Pilih kategori" />
              </SelectTrigger>
              <SelectContent>
                {store.categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fa-acquired">Tanggal perolehan</Label>
            <Input
              id="fa-acquired"
              type="date"
              value={assetForm.acquisitionDate}
              onChange={(event) =>
                setAssetForm((prev) => ({
                  ...prev,
                  acquisitionDate: event.target.value,
                }))
              }
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="fa-cost">Harga perolehan</Label>
              <Input
                id="fa-cost"
                type="number"
                min="0"
                step="any"
                value={assetForm.acquisitionCost}
                onChange={(event) =>
                  setAssetForm((prev) => ({
                    ...prev,
                    acquisitionCost: event.target.value,
                  }))
                }
                placeholder="0.00"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fa-salvage">Nilai sisa</Label>
              <Input
                id="fa-salvage"
                type="number"
                min="0"
                step="any"
                value={assetForm.salvageValue}
                onChange={(event) =>
                  setAssetForm((prev) => ({
                    ...prev,
                    salvageValue: event.target.value,
                  }))
                }
                placeholder="0"
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fa-life">Umur manfaat (bulan)</Label>
            <Input
              id="fa-life"
              type="number"
              min="1"
              step="1"
              value={assetForm.usefulLifeMonths}
              onChange={(event) =>
                setAssetForm((prev) => ({
                  ...prev,
                  usefulLifeMonths: event.target.value,
                }))
              }
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fa-notes">Catatan</Label>
            <Textarea
              id="fa-notes"
              value={assetForm.notes}
              onChange={(event) =>
                setAssetForm((prev) => ({
                  ...prev,
                  notes: event.target.value,
                }))
              }
              placeholder="Catatan opsional"
              rows={3}
            />
          </div>
        </form>
      </CreateSheet>

      <CreateSheet
        open={categorySheetOpen}
        onOpenChange={onCategorySheetOpenChange}
        title={editingCategoryId ? "Ubah kategori" : "Kategori"}
        description="Kategori aset opsional dengan umur manfaat bawaan."
        footer={
          <CreateSheetSubmit form="fa-category-form">
            <PlusIcon />
            {editingCategoryId ? "Simpan perubahan" : "Tambah kategori"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="fa-category-form"
          className="grid gap-4"
          onSubmit={onSaveCategory}
        >
          <div className="grid gap-2">
            <Label htmlFor="fa-cat-name">Nama</Label>
            <Input
              id="fa-cat-name"
              value={categoryForm.name}
              onChange={(event) =>
                setCategoryForm((prev) => ({
                  ...prev,
                  name: event.target.value,
                }))
              }
              placeholder="mis. Mesin"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="fa-cat-life">Umur manfaat bawaan (bulan)</Label>
            <Input
              id="fa-cat-life"
              type="number"
              min="1"
              step="1"
              value={categoryForm.defaultUsefulLifeMonths}
              onChange={(event) =>
                setCategoryForm((prev) => ({
                  ...prev,
                  defaultUsefulLifeMonths: event.target.value,
                }))
              }
              required
            />
          </div>
        </form>
        {store.categories.length > 0 ? (
          <div className="grid gap-2 border-t pt-4">
            <p className="text-sm font-medium">Existing categories</p>
            <ul className="grid gap-1.5">
              {store.categories.map((category) => (
                <li
                  key={category.id}
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{category.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {category.defaultUsefulLifeMonths} bulan (bawaan)
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => openEditCategory(category)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onDeleteCategory(category.id)}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CreateSheet>

      <Dialog open={disposeOpen} onOpenChange={setDisposeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Lepas aset</DialogTitle>
            <DialogDescription>
              {disposeAsset
                ? `Tandai ${disposeAsset.code} — ${disposeAsset.name} sebagai dilepas. Nilai buku ${formatFaMoney(bookValue(disposeAsset, currencySettings.code), currencySettings.code)}.`
                : "Catat pelepasan aset tetap."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onDisposeAsset}>
            <div className="grid gap-2">
              <Label htmlFor="fa-dispose-date">Tanggal pelepasan</Label>
              <Input
                id="fa-dispose-date"
                type="date"
                value={disposeForm.disposedAt}
                onChange={(event) =>
                  setDisposeForm((prev) => ({
                    ...prev,
                    disposedAt: event.target.value,
                  }))
                }
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fa-dispose-proceeds">Hasil penjualan</Label>
              <Input
                id="fa-dispose-proceeds"
                type="number"
                min="0"
                step="any"
                value={disposeForm.disposalProceeds}
                onChange={(event) =>
                  setDisposeForm((prev) => ({
                    ...prev,
                    disposalProceeds: event.target.value,
                  }))
                }
                placeholder="0.00"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="fa-dispose-notes">Catatan</Label>
              <Textarea
                id="fa-dispose-notes"
                value={disposeForm.notes}
                onChange={(event) =>
                  setDisposeForm((prev) => ({
                    ...prev,
                    notes: event.target.value,
                  }))
                }
                placeholder="Catatan opsional"
                rows={2}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDisposeOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit">
                <PackageMinusIcon />
                Lepas
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={depRunOpen} onOpenChange={setDepRunOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Proses penyusutan bulanan</DialogTitle>
            <DialogDescription>
              Garis lurus untuk aset aktif pada periode terpilih. Setiap periode hanya bisa dicatat sekali.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onRunDepreciation}>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="fa-dep-period">Periode</Label>
                <Input
                  id="fa-dep-period"
                  type="month"
                  value={depRunForm.period}
                  onChange={(event) => {
                    const period = event.target.value
                    setDepRunForm({
                      period,
                      runDate: period ? periodEndDate(period) : "",
                    })
                  }}
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fa-dep-date">Tanggal proses</Label>
                <Input
                  id="fa-dep-date"
                  type="date"
                  value={depRunForm.runDate}
                  onChange={(event) =>
                    setDepRunForm((prev) => ({
                      ...prev,
                      runDate: event.target.value,
                    }))
                  }
                  required
                />
              </div>
            </div>
            {depPreview && "error" in depPreview ? (
              <p className="text-sm text-destructive">{depPreview.error}</p>
            ) : depPreview ? (
              <div className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <p className="font-medium tabular-nums">
                  {formatFaMoney(
                    depPreview.totalAmount,
                    currencySettings.code,
                  )}{" "}
                  <span className="font-normal text-muted-foreground">
                    untuk {depPreview.lines.length} aset
                    
                  </span>
                </p>
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                  {depPreview.lines.map((line) => {
                    const asset = assetById.get(line.assetId)
                    return (
                      <li
                        key={line.id}
                        className="flex justify-between gap-2 tabular-nums"
                      >
                        <span className="truncate">
                          {asset?.code ?? "—"} {asset?.name}
                        </span>
                        <span>
                          {formatFaMoney(line.amount, currencySettings.code)}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDepRunOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={!depPreview || "error" in depPreview}
              >
                <CalculatorIcon />
                Catat proses
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
