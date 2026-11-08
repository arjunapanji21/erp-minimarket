"use client"

import { paymentTermsLabel, vendorCategoryLabel } from "@/lib/vendor-store"
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  BanIcon,
  Building2Icon,
  CheckCircle2Icon,
  ClockIcon,
  EllipsisVerticalIcon,
  FileUpIcon,
  PlusIcon,
  ShoppingCartIcon,
  StarIcon,
  TruckIcon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CreateSheet, CreateSheetSubmit } from "@/components/create-sheet"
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
import { pageSlice } from "@/lib/table-page"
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
import { GR_STORAGE_KEY, loadGrStore, type GoodsReceipt } from "@/lib/gr-store"
import { useTx } from "@/lib/i18n"
import {
  formatPoMoney,
  loadPoStore,
  PO_STORAGE_KEY,
  poTotal,
  type PurchaseOrder,
} from "@/lib/po-store"
import {
  applyVendorImport,
  createVendor,
  deleteVendor,
  loadVendorStore,
  nextVendorCode,
  parseVendorsImportJson,
  persistVendorStore,
  setVendorStatus,
  sortVendorsByName,
  summarizeVendors,
  updateVendor,
  VENDOR_CATEGORIES,
  VENDOR_PAYMENT_TERMS,
  VENDOR_STATUSES,
  VENDOR_STORAGE_KEY,
  vendorStatusLabel,
  type Vendor,
  type VendorStatus,
  type VendorStore,
} from "@/lib/vendor-store"

const columnHelper = createResourceColumnHelper<Vendor>()

type VendorActivity = {
  totalPoCount: number
  openPoCount: number
  grCount: number
  postedGrCount: number
  totalSpend: number
  spendCurrency: PurchaseOrder["currency"] | null
  recentPos: PurchaseOrder[]
}

type VendorPerformanceRow = Vendor & {
  totalPoCount: number
  openPoCount: number
  grCount: number
  totalSpend: number
  spendCurrency: PurchaseOrder["currency"] | null
}

const performanceColumnHelper =
  createResourceColumnHelper<VendorPerformanceRow>()

const EMPTY_ACTIVITY: VendorActivity = {
  totalPoCount: 0,
  openPoCount: 0,
  grCount: 0,
  postedGrCount: 0,
  totalSpend: 0,
  spendCurrency: null,
  recentPos: [],
}

type VendorFormState = {
  code: string
  name: string
  category: string
  contactPerson: string
  email: string
  phone: string
  city: string
  address: string
  taxId: string
  paymentTerms: string
  bankName: string
  bankAccount: string
  status: VendorStatus
  rating: string
  tags: string
  notes: string
}

function emptyVendorForm(code = ""): VendorFormState {
  return {
    code,
    name: "",
    category: "General Trading",
    contactPerson: "",
    email: "",
    phone: "",
    city: "",
    address: "",
    taxId: "",
    paymentTerms: "NET 30",
    bankName: "",
    bankAccount: "",
    status: "active",
    rating: "",
    tags: "",
    notes: "",
  }
}

function normalizeVendorName(value: string): string {
  return value.trim().toLowerCase()
}

function isOpenPo(order: PurchaseOrder): boolean {
  return (
    order.status === "draft" ||
    order.status === "sent" ||
    order.status === "partial"
  )
}

function buildActivityMap(
  orders: PurchaseOrder[],
  receipts: GoodsReceipt[],
): Map<string, VendorActivity> {
  const map = new Map<string, VendorActivity>()
  const ensure = (name: string): VendorActivity => {
    const key = normalizeVendorName(name)
    const existing = map.get(key)
    if (existing) return existing
    const next: VendorActivity = {
      totalPoCount: 0,
      openPoCount: 0,
      grCount: 0,
      postedGrCount: 0,
      totalSpend: 0,
      spendCurrency: null,
      recentPos: [],
    }
    map.set(key, next)
    return next
  }
  for (const order of orders) {
    const activity = ensure(order.vendor)
    activity.totalPoCount += 1
    if (isOpenPo(order)) activity.openPoCount += 1
    activity.totalSpend += poTotal(order)
    activity.spendCurrency ??= order.currency
    activity.recentPos.push(order)
  }
  for (const activity of map.values()) {
    activity.recentPos.sort((a, b) => b.date.localeCompare(a.date))
    activity.recentPos = activity.recentPos.slice(0, 5)
  }
  for (const receipt of receipts) {
    const activity = ensure(receipt.vendor)
    activity.grCount += 1
    if (receipt.status === "posted") activity.postedGrCount += 1
  }
  return map
}

function StatusBadge({ status }: { status: VendorStatus }) {
  if (status === "active") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {vendorStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "blacklisted") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <BanIcon className="size-3.5" />
        {vendorStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
    >
      <ClockIcon className="size-3.5" />
      {vendorStatusLabel(status)}
    </Badge>
  )
}

function RatingCell({ rating }: { rating: number }) {
  if (!rating) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex items-center gap-1 tabular-nums font-medium">
      <StarIcon className="size-3.5 fill-amber-400 text-amber-400" />
      {rating.toFixed(1)}
    </span>
  )
}

export function VendorManagementPage() {
  const tx = useTx()
  const [store, setStore] = useState<VendorStore>({ vendors: [] })
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [receipts, setReceipts] = useState<GoodsReceipt[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [categoryFilters, setCategoryFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [activeTab, setActiveTab] = useState("vendors")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<VendorFormState>(() => emptyVendorForm())
  const vendorImportRef = useRef<HTMLInputElement>(null)

  function refreshRelated() {
    try {
      setOrders(loadPoStore().orders)
    } catch {
      setOrders([])
    }
    try {
      setReceipts(loadGrStore().receipts)
    } catch {
      setReceipts([])
    }
  }

  useEffect(() => {
    void import("@/lib/party-bridges").then(({ syncVendorsWithAccountsPayable }) => {
      syncVendorsWithAccountsPayable()
      setStore(loadVendorStore())
      refreshRelated()
    })
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === VENDOR_STORAGE_KEY ||
        event.key === PO_STORAGE_KEY ||
        event.key === GR_STORAGE_KEY ||
        event.key === null
      ) {
        if (event.key === VENDOR_STORAGE_KEY || event.key === null) {
          setStore(loadVendorStore())
        }
        refreshRelated()
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const activityByVendor = useMemo(
    () => buildActivityMap(orders, receipts),
    [orders, receipts],
  )

  const activityFor = (vendor: Vendor): VendorActivity =>
    activityByVendor.get(normalizeVendorName(vendor.name)) ?? EMPTY_ACTIVITY

  const summary = useMemo(() => summarizeVendors(store.vendors), [store.vendors])

  const vendorsWithOpenPos = useMemo(
    () =>
      store.vendors.filter((vendor) => activityFor(vendor).openPoCount > 0)
        .length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.vendors, activityByVendor],
  )

  const sorted = useMemo(
    () => sortVendorsByName(store.vendors),
    [store.vendors],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.contactPerson.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.city.toLowerCase().includes(q) ||
        vendorStatusLabel(item.status).toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.includes(q)) ||
        (item.notes?.toLowerCase().includes(q) ?? false),
    )
  }, [sorted, query])

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.status),
    [queryFiltered],
  )
  const categoryFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.category),
    [queryFiltered],
  )
  const categoryOptions = useMemo(() => {
    const values = new Set<string>([
      ...VENDOR_CATEGORIES.map((item) => item.value),
      ...store.vendors.map((item) => item.category),
    ])
    return [...values].map((value) => ({ label: value, value }))
  }, [store.vendors])

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (statusFilters.length > 0 && !statusFilters.includes(item.status))
          return false
        if (
          categoryFilters.length > 0 &&
          !categoryFilters.includes(item.category)
        )
          return false
        return true
      }),
    [queryFiltered, statusFilters, categoryFilters],
  )

  const isFiltered =
    query.trim().length > 0 ||
    statusFilters.length > 0 ||
    categoryFilters.length > 0

  const performanceRows = useMemo<VendorPerformanceRow[]>(
    () =>
      filtered.map((vendor) => {
        const activity = activityFor(vendor)
        return {
          ...vendor,
          totalPoCount: activity.totalPoCount,
          openPoCount: activity.openPoCount,
          grCount: activity.grCount,
          totalSpend: activity.totalSpend,
          spendCurrency: activity.spendCurrency,
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, activityByVendor],
  )

  const pageRows = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )
  const performancePageRows = useMemo(
    () => pageSlice(performanceRows, pagination),
    [performanceRows, pagination],
  )

  const editingVendor = editingId
    ? store.vendors.find((item) => item.id === editingId) ?? null
    : null
  const editingActivity = editingVendor
    ? activityFor(editingVendor)
    : EMPTY_ACTIVITY

  function commitStore(next: VendorStore) {
    setStore(next)
    persistVendorStore(next)
  }

  function resetForm() {
    setForm(emptyVendorForm(nextVendorCode(store.vendors)))
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    refreshRelated()
    setForm(emptyVendorForm(nextVendorCode(store.vendors)))
    setSheetOpen(true)
  }

  async function onImportVendorsFile(file: File | null) {
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseVendorsImportJson(text)
      if (parsed.drafts.length === 0) {
        toast.error(
          parsed.errors[0]?.message ??
            tx("No vendors to import", "Tidak ada pemasok untuk diimpor"),
        )
        return
      }
      const result = applyVendorImport(store, parsed.drafts, "skip")
      persistVendorStore(result.store)
      setStore(result.store)
      toast.success(
        tx(
          `Imported ${result.created} vendors (${result.skipped} skipped)`,
          `Impor ${result.created} pemasok (${result.skipped} dilewati)`,
        ),
      )
      if (result.errors[0]) {
        toast.message(result.errors[0].message)
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : ""
      toast.error(
        detail
          ? tx(`Import failed: ${detail}`, `Impor gagal: ${detail}`)
          : tx("Import failed", "Impor gagal"),
      )
    } finally {
      if (vendorImportRef.current) vendorImportRef.current.value = ""
    }
  }

  function openEdit(vendor: Vendor) {
    refreshRelated()
    setEditingId(vendor.id)
    setForm({
      code: vendor.code,
      name: vendor.name,
      category: vendor.category,
      contactPerson: vendor.contactPerson,
      email: vendor.email,
      phone: vendor.phone,
      city: vendor.city,
      address: vendor.address,
      taxId: vendor.taxId,
      paymentTerms: vendor.paymentTerms,
      bankName: vendor.bankName ?? "",
      bankAccount: vendor.bankAccount ?? "",
      status: vendor.status,
      rating: vendor.rating ? String(vendor.rating) : "",
      tags: vendor.tags.join(", "),
      notes: vendor.notes ?? "",
    })
    setSheetOpen(true)
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    const input = {
      code: form.code,
      name: form.name,
      category: form.category,
      contactPerson: form.contactPerson,
      email: form.email,
      phone: form.phone,
      city: form.city,
      address: form.address,
      taxId: form.taxId,
      paymentTerms: form.paymentTerms,
      bankName: form.bankName,
      bankAccount: form.bankAccount,
      status: form.status,
      rating: Number(form.rating) || 0,
      tags: form.tags,
      notes: form.notes,
    }
    if (editingId) {
      const result = updateVendor(store, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      const updated = result.vendors.find((v) => v.id === editingId)
      if (updated) {
        void import("@/lib/party-bridges").then(({ ensureApVendorFromMaster }) => {
          ensureApVendorFromMaster(updated)
        })
      }
      toast.success("Pemasok diperbarui")
    } else {
      const created = createVendor(store, input)
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      commitStore({ vendors: [created, ...store.vendors] })
      void import("@/lib/party-bridges").then(({ ensureApVendorFromMaster }) => {
        ensureApVendorFromMaster(created)
      })
      toast.success("Pemasok dibuat (tersinkron ke Utang Usaha)")
    }
    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deleteVendor(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Pemasok dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteVendor(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada pemasok yang bisa dihapus")
      return
    }
    toast.success(`${removed} pemasok dihapus`)
  }

  function onSetStatus(id: string, status: VendorStatus): boolean {
    const result = setVendorStatus(store, id, status)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    if (editingId === id) {
      setForm((prev) => ({ ...prev, status }))
    }
    toast.success(`Status pemasok diubah menjadi ${vendorStatusLabel(status).toLowerCase()}`)
    return true
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Vendor>(),
        columnHelper.accessor("code", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kode" />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">{row.original.code}</span>
          ),
        }),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="text-left font-medium hover:underline"
              onClick={() => openEdit(row.original)}
            >
              {row.original.name}
            </button>
          ),
        }),
        columnHelper.accessor("category", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kategori" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">{vendorCategoryLabel(row.original.category)}</span>
          ),
        }),
        columnHelper.display({
          id: "contact",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kontak" />
          ),
          cell: ({ row }) => {
            const { contactPerson, email, phone } = row.original
            const primary = contactPerson || email || phone
            if (!primary) return <span className="text-muted-foreground">—</span>
            return (
              <div className="flex min-w-40 flex-col gap-0.5">
                <span className="font-medium">{primary}</span>
                {email && email !== primary ? (
                  <span className="text-xs text-muted-foreground">{email}</span>
                ) : null}
                {phone && phone !== primary ? (
                  <span className="text-xs text-muted-foreground">{phone}</span>
                ) : null}
              </div>
            )
          },
        }),
        columnHelper.accessor("city", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kota" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">{row.original.city || "—"}</span>
          ),
        }),
        columnHelper.accessor("paymentTerms", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Termin Pembayaran" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {paymentTermsLabel(row.original.paymentTerms)}
            </span>
          ),
        }),
        columnHelper.accessor("rating", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Peringkat" />
          ),
          cell: ({ row }) => <RatingCell rating={row.original.rating} />,
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "openPos",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PO terbuka" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {activityFor(row.original).openPoCount}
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
                    Ubah / Lihat detail
                  </DropdownMenuItem>
                  {item.status !== "active" ? (
                    <DropdownMenuItem
                      onClick={() => onSetStatus(item.id, "active")}
                    >
                      <CheckCircle2Icon className="size-3.5" />
                      Aktifkan
                    </DropdownMenuItem>
                  ) : null}
                  {item.status !== "on-hold" ? (
                    <DropdownMenuItem
                      onClick={() => onSetStatus(item.id, "on-hold")}
                    >
                      <ClockIcon className="size-3.5" />
                      Tahan
                    </DropdownMenuItem>
                  ) : null}
                  {item.status !== "blacklisted" ? (
                    <DropdownMenuItem
                      onClick={() => onSetStatus(item.id, "blacklisted")}
                    >
                      <BanIcon className="size-3.5" />
                      Blacklist
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => onDelete(item.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.vendors, activityByVendor],
  )

  const performanceColumns = useMemo(
    () =>
      performanceColumnHelper.columns([
        ...resourceBaseColumns<VendorPerformanceRow>(),
        performanceColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="text-left font-medium hover:underline"
              onClick={() => openEdit(row.original)}
            >
              {row.original.name}
            </button>
          ),
        }),
        performanceColumnHelper.accessor("category", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kategori" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">{vendorCategoryLabel(row.original.category)}</span>
          ),
        }),
        performanceColumnHelper.accessor("rating", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Peringkat" />
          ),
          cell: ({ row }) => <RatingCell rating={row.original.rating} />,
        }),
        performanceColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        performanceColumnHelper.accessor("totalPoCount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Total PO" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">{row.original.totalPoCount}</span>
          ),
        }),
        performanceColumnHelper.accessor("openPoCount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PO terbuka" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">{row.original.openPoCount}</span>
          ),
        }),
        performanceColumnHelper.accessor("grCount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Penerimaan Barang" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">{row.original.grCount}</span>
          ),
        }),
        performanceColumnHelper.display({
          id: "spend",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Total Nilai PO" />
          ),
          cell: ({ row }) =>
            row.original.spendCurrency ? (
              <span className="font-medium tabular-nums">
                {formatPoMoney(row.original.totalSpend, row.original.spendCurrency)}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            ),
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.vendors],
  )

  const filterSlot = (
    <div className="flex flex-wrap items-center gap-2">
      <DataTableFacetedFilter
        title="Status"
        options={VENDOR_STATUSES}
        value={statusFilters}
        onValueChange={setStatusFilters}
        facets={statusFacets}
      />
      <DataTableFacetedFilter
        title="Kategori"
        options={categoryOptions}
        value={categoryFilters}
        onValueChange={setCategoryFilters}
        facets={categoryFacets}
      />
      {isFiltered ? (
        <DataTableToolbarReset
          onReset={() => {
            setQuery("")
            setStatusFilters([])
            setCategoryFilters([])
          }}
        />
      ) : null}
    </div>
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Vendor Management", "Manajemen Vendor")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx("Supplier master, contacts, payment terms, and performance — offline in localStorage.", "Data induk pemasok, kontak, termin pembayaran, dan kinerja — offline di penyimpanan lokal.")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={vendorImportRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => onImportVendorsFile(e.target.files?.[0] ?? null)}
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => vendorImportRef.current?.click()}
              >
                <FileUpIcon />
                Impor JSON
              </Button>
              <Button size="sm" onClick={openCreate}>
                <PlusIcon />
                Pemasok baru
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @3xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Building2Icon className="size-3.5" />
                  Total pemasok
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.totalCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  di master pemasok
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <CheckCircle2Icon className="size-3.5" />
                  Pemasok aktif
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.activeCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  tersedia untuk pesanan baru
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <BanIcon className="size-3.5" />
                  Ditahan / Daftar hitam
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.onHoldCount + summary.blacklistedCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {summary.onHoldCount} ditahan · {summary.blacklistedCount}{" "}
                  blacklisted
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ShoppingCartIcon className="size-3.5" />
                  Pemasok dengan PO terbuka
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {vendorsWithOpenPos}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  PO draf, terkirim, atau sebagian
                </p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="vendors">
                Pemasok
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {filtered.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="performance">
                Kinerja
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {performanceRows.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="vendors" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">Pemasok</h3>
                  <p className="text-sm text-muted-foreground">
                    Buka pemasok untuk melihat kontak, rekening bank, dan aktivitas PO / penerimaan terkait.
                  </p>
                </div>
                <ResourceDataTable
                  data={pageRows}
                  columns={columns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari kode, pemasok, kontak, kota, tag…"
                  batchEntityName="pemasok"
                  onBatchDelete={onBulkDelete}
                  addLabel="Pemasok baru"
                  onAddClick={openCreate}
                  filterSlot={filterSlot}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filtered.length}
                  pagination={pagination}
                  onPaginationChange={setPagination}
                />
              </div>
            </TabsContent>

            <TabsContent value="performance" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Kinerja Pemasok
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Peringkat dan aktivitas PO / penerimaan barang diambil (hanya-baca) dari Pesanan Pembelian dan Penerimaan Barang.
                  </p>
                </div>
                <ResourceDataTable
                  data={performancePageRows}
                  columns={performanceColumns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari kode, pemasok, kontak, kota, tag…"
                  batchEntityName="pemasok"
                  onBatchDelete={onBulkDelete}
                  addLabel="Pemasok baru"
                  onAddClick={openCreate}
                  filterSlot={filterSlot}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={performanceRows.length}
                  pagination={pagination}
                  onPaginationChange={setPagination}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? "Ubah pemasok" : "Pemasok baru"}
        description="Data induk untuk pembelian, undangan RFQ, dan termin pembayaran."
        footer={
          <CreateSheetSubmit form="vendor-form">
            <PlusIcon />
            {editingId ? "Simpan perubahan" : "Buat pemasok"}
          </CreateSheetSubmit>
        }
      >
        <form id="vendor-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-code">Kode</Label>
              <Input
                id="vendor-code"
                value={form.code}
                onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value }))}
                placeholder={nextVendorCode(store.vendors)}
              />
              <p className="text-xs text-muted-foreground">
                Biarkan sesuai saran atau isi kode unik sendiri.
              </p>
            </div>
            <div className="grid gap-2">
              <Label>Status</Label>
              <Select
                value={form.status}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, status: value as VendorStatus }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {VENDOR_STATUSES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="vendor-name">Nama</Label>
            <Input
              id="vendor-name"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Nama pemasok atau perusahaan"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Kategori</Label>
              <Select
                value={form.category}
                onValueChange={(value) => setForm((prev) => ({ ...prev, category: value }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Kategori" />
                </SelectTrigger>
                <SelectContent>
                  {categoryOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Termin Pembayaran</Label>
              <Select
                value={form.paymentTerms}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, paymentTerms: value }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Termin pembayaran" />
                </SelectTrigger>
                <SelectContent>
                  {VENDOR_PAYMENT_TERMS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-contact">Narahubung</Label>
              <Input
                id="vendor-contact"
                value={form.contactPerson}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, contactPerson: e.target.value }))
                }
                placeholder="Kontak utama"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-phone">Telepon</Label>
              <Input
                id="vendor-phone"
                value={form.phone}
                onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                placeholder="+62 …"
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="vendor-email">Email</Label>
            <Input
              id="vendor-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
              placeholder="sales@pemasok.co.id"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-city">Kota</Label>
              <Input
                id="vendor-city"
                value={form.city}
                onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                placeholder="Kota"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-rating">Peringkat (0–5)</Label>
              <Input
                id="vendor-rating"
                type="number"
                min={0}
                max={5}
                step="0.1"
                inputMode="decimal"
                value={form.rating}
                onChange={(e) => setForm((prev) => ({ ...prev, rating: e.target.value }))}
                placeholder="Belum dinilai"
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="vendor-address">Alamat</Label>
            <Textarea
              id="vendor-address"
              value={form.address}
              onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
              placeholder="Alamat jalan"
              rows={2}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-tax">NPWP</Label>
              <Input
                id="vendor-tax"
                value={form.taxId}
                onChange={(e) => setForm((prev) => ({ ...prev, taxId: e.target.value }))}
                placeholder="00.000.000.0-000.000"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-tags">Label</Label>
              <Input
                id="vendor-tags"
                value={form.tags}
                onChange={(e) => setForm((prev) => ({ ...prev, tags: e.target.value }))}
                placeholder="ppe, safety"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="vendor-bank">Nama Bank</Label>
              <Input
                id="vendor-bank"
                value={form.bankName}
                onChange={(e) => setForm((prev) => ({ ...prev, bankName: e.target.value }))}
                placeholder="Opsional"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor-bank-account">Nomor Rekening</Label>
              <Input
                id="vendor-bank-account"
                value={form.bankAccount}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, bankAccount: e.target.value }))
                }
                placeholder="Opsional"
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="vendor-notes">Catatan</Label>
            <Textarea
              id="vendor-notes"
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Catatan internal (opsional)"
              rows={2}
            />
          </div>

          {editingId && editingVendor ? (
            <div className="grid gap-3 rounded-lg border p-3">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <TruckIcon className="size-4 text-muted-foreground" />
                Aktivitas Terkait
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.openPoCount}
                  </p>
                  <p className="text-xs text-muted-foreground">PO terbuka</p>
                </div>
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.totalPoCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Total PO</p>
                </div>
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.grCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Penerimaan barang</p>
                </div>
              </div>
              {editingActivity.recentPos.length > 0 ? (
                <div className="grid gap-1">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <UsersIcon className="size-3.5" />
                    PO terbaru
                  </p>
                  {editingActivity.recentPos.map((order) => (
                    <div
                      key={order.id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="font-medium tabular-nums">{order.number}</span>
                      <span className="text-muted-foreground">
                        {order.date} · {order.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Belum ada PO yang memakai nama pemasok ini.
                </p>
              )}
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {form.status !== "active" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingVendor.id, "active")}
                  >
                    <CheckCircle2Icon />
                    Aktifkan
                  </Button>
                ) : null}
                {form.status !== "on-hold" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingVendor.id, "on-hold")}
                  >
                    <ClockIcon />
                    Tahan
                  </Button>
                ) : null}
                {form.status !== "blacklisted" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingVendor.id, "blacklisted")}
                  >
                    <BanIcon />
                    Blacklist
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </form>
      </CreateSheet>
    </div>
  )
}
