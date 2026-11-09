"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  ClipboardListIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  InboxIcon,
  PlusIcon,
  SendIcon,
  ShoppingCartIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  Trash2Icon,
  XCircleIcon,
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
import { Textarea } from "@starter/ui/textarea"
import {
  approvePurchaseRequisition,
  canApproveOrRejectPr,
  canConvertPrToPo,
  canEditPr,
  canSubmitPr,
  createPurchaseRequisition,
  deletePurchaseRequisition,
  formatPrMoney,
  loadPrStore,
  nextPrNumber,
  persistPrStore,
  PR_DEPARTMENTS,
  PR_STATUSES,
  prStatusLabel,
  prTotal,
  rejectPurchaseRequisition,
  sortRequisitionsNewestFirst,
  submitPurchaseRequisition,
  summarizePr,
  updatePurchaseRequisition,
  type PrStatus,
  type PrStore,
  type PurchaseRequisition,
} from "@/lib/pr-store"
import {
  CURRENCY_OPTIONS,
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<PurchaseRequisition>()

type LineFormState = {
  key: string
  id?: string
  description: string
  quantity: string
  unit: string
  estimatedPrice: string
}

type PrFormState = {
  number: string
  requester: string
  department: string
  date: string
  status: PrStatus
  currency: CurrencyCode
  notes: string
  lines: LineFormState[]
}

function emptyLine(): LineFormState {
  return {
    key: `line_${Math.random().toString(36).slice(2, 9)}`,
    description: "",
    quantity: "1",
    unit: "pcs",
    estimatedPrice: "",
  }
}

function emptyPrForm(
  currency: CurrencyCode,
  number = "",
): PrFormState {
  return {
    number,
    requester: "",
    department: PR_DEPARTMENTS[0],
    date: businessDate(new Date()),
    status: "draft",
    currency,
    notes: "",
    lines: [emptyLine()],
  }
}

function StatusBadge({ status }: { status: PrStatus }) {
  if (status === "approved") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {prStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "submitted") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
      >
        <InboxIcon className="size-3.5" />
        {prStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "rejected") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {prStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "ordered") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"
      >
        <ShoppingCartIcon className="size-3.5" />
        {prStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {prStatusLabel(status)}
    </Badge>
  )
}

export function PurchaseRequisitionsPage() {
  const tx = useTx()
  const [store, setStore] = useState<PrStore>({ requisitions: [] })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<PrFormState>(() => emptyPrForm("USD"))

  useEffect(() => {
    const loaded = loadPrStore()
    setStore(loaded)
    setCurrencySettings(loadCurrencySettings())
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

  const summary = useMemo(
    () => summarizePr(store.requisitions, currencySettings.code),
    [store.requisitions, currencySettings.code],
  )

  const sorted = useMemo(
    () => sortRequisitionsNewestFirst(store.requisitions),
    [store.requisitions],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(
      (item) =>
        item.number.toLowerCase().includes(q) ||
        item.requester.toLowerCase().includes(q) ||
        item.department.toLowerCase().includes(q) ||
        prStatusLabel(item.status).toLowerCase().includes(q) ||
        (item.notes?.toLowerCase().includes(q) ?? false) ||
        item.lines.some((line) =>
          line.description.toLowerCase().includes(q),
        ),
    )
  }, [sorted, query])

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

  const pageRows = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )

  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  const formTotal = useMemo(() => {
    const sum = form.lines.reduce((acc, line) => {
      const qty = Math.max(0, Number(line.quantity) || 0)
      const price = Math.max(0, Number(line.estimatedPrice) || 0)
      return acc + qty * price
    }, 0)
    return sum
  }, [form.lines])

  const formReadOnly = Boolean(
    editingId &&
      store.requisitions.find((item) => item.id === editingId) &&
      !canEditPr(
        store.requisitions.find((item) => item.id === editingId)!.status,
      ),
  )

  function commitStore(next: PrStore) {
    setStore(next)
    persistPrStore(next)
  }

  function resetForm() {
    setForm(
      emptyPrForm(currencySettings.code, nextPrNumber(store.requisitions)),
    )
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setForm(
      emptyPrForm(currencySettings.code, nextPrNumber(store.requisitions)),
    )
    setSheetOpen(true)
  }

  function openEdit(requisition: PurchaseRequisition) {
    setEditingId(requisition.id)
    setForm({
      number: requisition.number,
      requester: requisition.requester,
      department: requisition.department,
      date: requisition.date,
      status: requisition.status,
      currency: requisition.currency,
      notes: requisition.notes ?? "",
      lines:
        requisition.lines.length > 0
          ? requisition.lines.map((line) => ({
              key: line.id,
              id: line.id,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
              estimatedPrice: String(line.estimatedPrice),
            }))
          : [emptyLine()],
    })
    setSheetOpen(true)
  }

  function updateLine(
    key: string,
    patch: Partial<Omit<LineFormState, "key">>,
  ) {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) =>
        line.key === key ? { ...line, ...patch } : line,
      ),
    }))
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) {
      toast.error("PR ini tidak bisa diubah")
      return
    }

    const lines = form.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: Number(line.quantity) || 0,
      unit: line.unit,
      estimatedPrice: Number(line.estimatedPrice) || 0,
    }))

    if (editingId) {
      const result = updatePurchaseRequisition(store, editingId, {
        number: form.number,
        requester: form.requester,
        department: form.department,
        date: form.date,
        status: form.status,
        currency: form.currency,
        lines,
        notes: form.notes,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Permintaan pembelian diperbarui")
    } else {
      const created = createPurchaseRequisition({
        number: form.number,
        requester: form.requester,
        department: form.department,
        date: form.date,
        status: "draft",
        currency: form.currency,
        lines,
        notes: form.notes,
      })
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      const duplicate = store.requisitions.some(
        (item) =>
          item.number.trim().toLowerCase() ===
          created.number.trim().toLowerCase(),
      )
      if (duplicate) {
        toast.error("Nomor PR sudah ada")
        return
      }
      commitStore({
        requisitions: [created, ...store.requisitions],
      })
      toast.success("Permintaan pembelian dibuat")
    }

    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deletePurchaseRequisition(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Permintaan pembelian dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deletePurchaseRequisition(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada PR yang bisa dihapus")
      return
    }
    toast.success(`${removed} PR dihapus`)
  }

  function onSubmit(id: string): boolean {
    const result = submitPurchaseRequisition(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PR diajukan untuk persetujuan")
    return true
  }

  function onApprove(id: string): boolean {
    const result = approvePurchaseRequisition(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PR disetujui")
    return true
  }

  function onReject(id: string): boolean {
    const result = rejectPurchaseRequisition(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("PR ditolak")
    return true
  }

  function onConvertToPo(requisition: PurchaseRequisition) {
    if (!canConvertPrToPo(requisition.status)) {
      toast.error("Hanya PR yang disetujui yang bisa dikonversi menjadi PO")
      return
    }
    toast.message("Konversi ke PO segera hadir", {
      description: `${requisition.number} akan tertaut ke Pesanan Pembelian setelah halaman tersebut siap.`,
    })
  }

  const rowActions = useLatestHandlers({ onDelete, onSubmit, onReject, onApprove })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<PurchaseRequisition>(),
        columnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PR #" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="font-medium text-left hover:underline"
              onClick={() => openEdit(row.original)}
            >
              {row.original.number}
            </button>
          ),
        }),
        columnHelper.accessor("requester", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemohon" />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.requester}</span>
          ),
        }),
        columnHelper.accessor("department", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Departemen" />
          ),
          cell: ({ row }) => (
            <span className="text-muted-foreground">
              {row.original.department}
            </span>
          ),
        }),
        columnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tanggal" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "total",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Total" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatPrMoney(prTotal(row.original), row.original.currency)}
            </span>
          ),
        }),
        columnHelper.display({
          id: "lines",
          header: () => (
            <span className="text-muted-foreground">Baris</span>
          ),
          cell: ({ row }) => (
            <Badge variant="secondary" className="tabular-nums">
              {row.original.lines.length}
            </Badge>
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
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => openEdit(item)}>
                    {canEditPr(item.status) ? "Edit" : "Lihat detail"}
                  </DropdownMenuItem>
                  {canSubmitPr(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onSubmit(item.id)}>
                      <SendIcon className="size-3.5" />
                      Ajukan
                    </DropdownMenuItem>
                  ) : null}
                  {canApproveOrRejectPr(item.status) ? (
                    <>
                      <DropdownMenuItem onClick={() => rowActions.onApprove(item.id)}>
                        <ThumbsUpIcon className="size-3.5" />
                        Setujui
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => rowActions.onReject(item.id)}>
                        <ThumbsDownIcon className="size-3.5" />
                        Tolak
                      </DropdownMenuItem>
                    </>
                  ) : null}
                  <DropdownMenuItem
                    disabled={!canConvertPrToPo(item.status)}
                    onClick={() => onConvertToPo(item)}
                  >
                    <ShoppingCartIcon className="size-3.5" />
                    Jadikan PO
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={item.status === "ordered"}
                    onClick={() => rowActions.onDelete(item.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [store.requisitions, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Purchase Requisitions", "Permintaan Pembelian")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx("Internal purchase requests with line estimates — stored offline in localStorage.", "Permintaan pembelian internal dengan estimasi per baris — tersimpan offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              PR baru
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ClipboardListIcon className="size-3.5" />
                  Open PRs
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.openCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {formatMoney(summary.openTotal, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}{" "}
                  · draft + submitted
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ClockIcon className="size-3.5" />
                  Menunggu persetujuan
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.pendingApprovalCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {formatMoney(summary.pendingTotal, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}{" "}
                  menunggu keputusan
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <CheckCircle2Icon className="size-3.5" />
                  Disetujui bulan ini
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.approvedThisMonthCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {formatMoney(summary.approvedThisMonthTotal, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}{" "}
                  · {summary.currency}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                Permintaan
              </h3>
              <p className="text-sm text-muted-foreground">
                Buka baris untuk melihat atau mengubah item. Nominal memakai pengaturan mata uang toko saat membuat PR baru.
              </p>
            </div>
            <ResourceDataTable
              data={pageRows}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari PR, pemohon, departemen, barang…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="PR"
              onBatchDelete={onBulkDelete}
              addLabel="PR baru"
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title="Status"
                    options={PR_STATUSES}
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

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={
          editingId
            ? formReadOnly
              ? "Lihat permintaan pembelian"
              : "Ubah permintaan pembelian"
            : "Permintaan pembelian baru"
        }
        description={
          formReadOnly
            ? "Status diajukan dan setelahnya hanya bisa dilihat. Gunakan aksi baris untuk menyetujui, menolak, atau mengonversi."
            : "Detail header dan perkiraan item. Simpan sebagai draf, lalu ajukan untuk persetujuan."
        }
        footer={
          formReadOnly ? (
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => onSheetOpenChange(false)}
            >
              Tutup
            </Button>
          ) : (
            <CreateSheetSubmit form="pr-form">
              <PlusIcon />
              {editingId ? "Simpan perubahan" : "Buat PR"}
            </CreateSheetSubmit>
          )
        }
      >
        <form id="pr-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="pr-number">Nomor</Label>
              <Input
                id="pr-number"
                value={form.number}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="PR-1007"
                disabled={formReadOnly}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pr-date">Tanggal</Label>
              <Input
                id="pr-date"
                type="date"
                value={form.date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, date: e.target.value }))
                }
                disabled={formReadOnly}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="pr-requester">Pemohon</Label>
            <Input
              id="pr-requester"
              value={form.requester}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, requester: e.target.value }))
              }
              placeholder="e.g. Ayu Lestari"
              disabled={formReadOnly}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Departemen</Label>
              <Select
                value={form.department}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, department: value }))
                }
                disabled={formReadOnly}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Departemen" />
                </SelectTrigger>
                <SelectContent>
                  {[
                    ...new Set([
                      ...PR_DEPARTMENTS,
                      ...(form.department ? [form.department] : []),
                    ]),
                  ].map((department) => (
                    <SelectItem key={department} value={department}>
                      {department}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Mata uang</Label>
              <Select
                value={form.currency}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    currency: value as CurrencyCode,
                  }))
                }
                disabled={formReadOnly}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Mata uang" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((option) => (
                    <SelectItem key={option.code} value={option.code}>
                      {option.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {editingId ? (
            <div className="grid gap-2">
              <Label>Status</Label>
              <div className="flex h-9 items-center">
                <StatusBadge status={form.status} />
              </div>
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label htmlFor="pr-notes">Catatan</Label>
            <Textarea
              id="pr-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Alasan (opsional)"
              rows={2}
              disabled={formReadOnly}
            />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between">
              <Label>Rincian barang</Label>
              {!formReadOnly ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      lines: [...prev.lines, emptyLine()],
                    }))
                  }
                >
                  <PlusIcon />
                  Tambah baris
                </Button>
              ) : null}
            </div>

            {form.lines.map((line, index) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Baris {index + 1}
                  </span>
                  {!formReadOnly && form.lines.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          lines: prev.lines.filter(
                            (item) => item.key !== line.key,
                          ),
                        }))
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                      <span className="sr-only">Hapus baris</span>
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  <Label className="sr-only">Barang / deskripsi</Label>
                  <Input
                    value={line.description}
                    onChange={(e) =>
                      updateLine(line.key, { description: e.target.value })
                    }
                    placeholder="Barang atau deskripsi"
                    disabled={formReadOnly}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Qty</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(e) =>
                        updateLine(line.key, { quantity: e.target.value })
                      }
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Satuan</Label>
                    <Input
                      value={line.unit}
                      onChange={(e) =>
                        updateLine(line.key, { unit: e.target.value })
                      }
                      placeholder="pcs"
                      disabled={formReadOnly}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Est. price</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.estimatedPrice}
                      onChange={(e) =>
                        updateLine(line.key, {
                          estimatedPrice: e.target.value,
                        })
                      }
                      placeholder="0"
                      disabled={formReadOnly}
                    />
                  </div>
                </div>
                <p className="text-xs tabular-nums text-muted-foreground">
                  Total baris{" "}
                  {formatPrMoney(
                    Math.max(0, Number(line.quantity) || 0) *
                      Math.max(0, Number(line.estimatedPrice) || 0),
                    form.currency,
                  )}
                </p>
              </div>
            ))}

            <div
              className={cn(
                "rounded-lg border px-3 py-2 text-sm",
                "border-border bg-muted/30",
              )}
            >
              <div className="flex justify-between tabular-nums">
                <span className="text-muted-foreground">Perkiraan total</span>
                <span className="font-medium">
                  {formatPrMoney(formTotal, form.currency)}
                </span>
              </div>
            </div>
          </div>

          {editingId ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSubmitPr(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onSubmit(editingId)) {
                      setForm((prev) => ({ ...prev, status: "submitted" }))
                    }
                  }}
                >
                  <SendIcon />
                  Ajukan
                </Button>
              ) : null}
              {canApproveOrRejectPr(form.status) ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (onApprove(editingId)) {
                        setForm((prev) => ({ ...prev, status: "approved" }))
                      }
                    }}
                  >
                    <ThumbsUpIcon />
                    Setujui
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (onReject(editingId)) {
                        setForm((prev) => ({ ...prev, status: "rejected" }))
                      }
                    }}
                  >
                    <ThumbsDownIcon />
                    Tolak
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!canConvertPrToPo(form.status)}
                onClick={() => {
                  const current = store.requisitions.find(
                    (item) => item.id === editingId,
                  )
                  if (current) onConvertToPo(current)
                }}
              >
                <ShoppingCartIcon />
                Jadikan PO
              </Button>
            </div>
          ) : null}
        </form>
      </CreateSheet>
    </div>
  )
}
