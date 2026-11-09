"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  CheckCircle2Icon,
  ClipboardListIcon,
  EllipsisVerticalIcon,
  FileStackIcon,
  FileTextIcon,
  InboxIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
  TrophyIcon,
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
import {
  AmountInput,
  parseNominalInput,
} from "@/components/amount-input"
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
  CURRENCY_OPTIONS,
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import {
  awardRequestForQuotation,
  canAwardRfq,
  canCancelRfq,
  canEditRfq,
  canRecordQuote,
  canSendRfq,
  cancelRequestForQuotation,
  createRequestForQuotation,
  deleteRequestForQuotation,
  formatRfqMoney,
  listApprovedPurchaseRequisitions,
  loadRfqStore,
  nextRfqNumber,
  persistRfqStore,
  recordVendorQuote,
  RFQ_STATUSES,
  rfqStatusLabel,
  sendRequestForQuotation,
  sortRfqsNewestFirst,
  summarizeRfq,
  updateRequestForQuotation,
  type RequestForQuotation,
  type RfqStatus,
  type RfqStore,
} from "@/lib/rfq-store"
import {
  PR_STORAGE_KEY,
  type PurchaseRequisition,
} from "@/lib/pr-store"
import { cn } from "@/lib/utils"
import { useTx } from "@/lib/i18n"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<RequestForQuotation>()

const NONE_PR = "__none__"

type LineFormState = {
  key: string
  id?: string
  description: string
  quantity: string
  unit: string
}

type RfqFormState = {
  number: string
  date: string
  dueDate: string
  status: RfqStatus
  currency: CurrencyCode
  prKey: string
  inviteesText: string
  notes: string
  lines: LineFormState[]
}

function emptyLine(): LineFormState {
  return {
    key: `line_${Math.random().toString(36).slice(2, 9)}`,
    description: "",
    quantity: "1",
    unit: "pcs",
  }
}

function emptyRfqForm(
  currency: CurrencyCode,
  number = "",
): RfqFormState {
  const date = businessDate(new Date())
  const due = new Date()
  due.setDate(due.getDate() + 7)
  return {
    number,
    date,
    dueDate: businessDate(due),
    status: "draft",
    currency,
    prKey: NONE_PR,
    inviteesText: "",
    notes: "",
    lines: [emptyLine()],
  }
}

function parseInvitees(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ]
}

function prKeyFor(pr: PurchaseRequisition): string {
  return `${pr.id}::${pr.number}`
}

function StatusBadge({ status }: { status: RfqStatus }) {
  if (status === "awarded") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <TrophyIcon className="size-3.5" />
        {rfqStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "sent") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"
      >
        <SendIcon className="size-3.5" />
        {rfqStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "received") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
      >
        <InboxIcon className="size-3.5" />
        {rfqStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "cancelled") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {rfqStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {rfqStatusLabel(status)}
    </Badge>
  )
}

export function RequestForQuotationPage() {
  const tx = useTx()
  const [store, setStore] = useState<RfqStore>({ rfqs: [] })
  const [approvedPrs, setApprovedPrs] = useState<PurchaseRequisition[]>([])
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<RfqFormState>(() => emptyRfqForm("USD"))

  const [quoteDialogOpen, setQuoteDialogOpen] = useState(false)
  const [quoteRfqId, setQuoteRfqId] = useState<string | null>(null)
  const [quoteVendor, setQuoteVendor] = useState("")
  const [quoteAmount, setQuoteAmount] = useState("")
  const [quoteNotes, setQuoteNotes] = useState("")

  const [awardDialogOpen, setAwardDialogOpen] = useState(false)
  const [awardRfqId, setAwardRfqId] = useState<string | null>(null)
  const [awardVendor, setAwardVendor] = useState("")

  useEffect(() => {
    setStore(loadRfqStore())
    setApprovedPrs(listApprovedPurchaseRequisitions())
    setCurrencySettings(loadCurrencySettings())
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshPrs = () => setApprovedPrs(listApprovedPurchaseRequisitions())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) {
        refreshCurrency()
      }
      if (event.key === PR_STORAGE_KEY || event.key === null) {
        refreshPrs()
      }
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const summary = useMemo(() => summarizeRfq(store.rfqs), [store.rfqs])

  const sorted = useMemo(
    () => sortRfqsNewestFirst(store.rfqs),
    [store.rfqs],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(
      (item) =>
        item.number.toLowerCase().includes(q) ||
        (item.prNumber?.toLowerCase().includes(q) ?? false) ||
        rfqStatusLabel(item.status).toLowerCase().includes(q) ||
        item.invitees.some((name) => name.toLowerCase().includes(q)) ||
        (item.notes?.toLowerCase().includes(q) ?? false) ||
        (item.awardedVendor?.toLowerCase().includes(q) ?? false) ||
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

  const formReadOnly = Boolean(
    editingId &&
      store.rfqs.find((item) => item.id === editingId) &&
      !canEditRfq(
        store.rfqs.find((item) => item.id === editingId)!.status,
      ),
  )

  const quoteTarget = quoteRfqId
    ? store.rfqs.find((item) => item.id === quoteRfqId)
    : undefined
  const awardTarget = awardRfqId
    ? store.rfqs.find((item) => item.id === awardRfqId)
    : undefined

  const editingRfq = editingId
    ? store.rfqs.find((item) => item.id === editingId)
    : undefined

  function commitStore(next: RfqStore) {
    setStore(next)
    persistRfqStore(next)
  }

  function resetForm() {
    setForm(
      emptyRfqForm(currencySettings.code, nextRfqNumber(store.rfqs)),
    )
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    setApprovedPrs(listApprovedPurchaseRequisitions())
    setForm(
      emptyRfqForm(currencySettings.code, nextRfqNumber(store.rfqs)),
    )
    setSheetOpen(true)
  }

  function openEdit(rfq: RequestForQuotation) {
    setApprovedPrs(listApprovedPurchaseRequisitions())
    setEditingId(rfq.id)
    setForm({
      number: rfq.number,
      date: rfq.date,
      dueDate: rfq.dueDate,
      status: rfq.status,
      currency: rfq.currency,
      prKey:
        rfq.prId && rfq.prNumber
          ? `${rfq.prId}::${rfq.prNumber}`
          : NONE_PR,
      inviteesText: rfq.invitees.join("\n"),
      notes: rfq.notes ?? "",
      lines:
        rfq.lines.length > 0
          ? rfq.lines.map((line) => ({
              key: line.id,
              id: line.id,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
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

  function resolvePrLink(prKey: string): {
    prId?: string
    prNumber?: string
  } {
    if (!prKey || prKey === NONE_PR) return {}
    const [prId, prNumber] = prKey.split("::")
    if (!prId || !prNumber) return {}
    return { prId, prNumber }
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    if (formReadOnly) {
      toast.error("RFQ ini tidak bisa diubah")
      return
    }

    const lines = form.lines.map((line) => ({
      id: line.id,
      description: line.description,
      quantity: Number(line.quantity) || 0,
      unit: line.unit,
    }))
    const invitees = parseInvitees(form.inviteesText)
    const { prId, prNumber } = resolvePrLink(form.prKey)

    if (editingId) {
      const result = updateRequestForQuotation(store, editingId, {
        number: form.number,
        date: form.date,
        dueDate: form.dueDate,
        currency: form.currency,
        prId,
        prNumber,
        invitees,
        lines,
        notes: form.notes,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("RFQ diperbarui")
    } else {
      const created = createRequestForQuotation({
        number: form.number,
        date: form.date,
        dueDate: form.dueDate,
        status: "draft",
        currency: form.currency,
        prId,
        prNumber,
        invitees,
        lines,
        notes: form.notes,
      })
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      const duplicate = store.rfqs.some(
        (item) =>
          item.number.trim().toLowerCase() ===
          created.number.trim().toLowerCase(),
      )
      if (duplicate) {
        toast.error("Nomor RFQ sudah ada")
        return
      }
      commitStore({
        rfqs: [created, ...store.rfqs],
      })
      toast.success("RFQ dibuat")
    }

    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deleteRequestForQuotation(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("RFQ dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteRequestForQuotation(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada RFQ yang bisa dihapus")
      return
    }
    toast.success(`${removed} RFQ dihapus`)
  }

  function onSend(id: string): boolean {
    const result = sendRequestForQuotation(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("RFQ terkirim ke pemasok undangan")
    return true
  }

  function onCancel(id: string): boolean {
    const result = cancelRequestForQuotation(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    toast.success("RFQ dibatalkan")
    return true
  }

  function openQuoteDialog(rfq: RequestForQuotation) {
    setQuoteRfqId(rfq.id)
    setQuoteVendor(rfq.invitees[0] ?? "")
    setQuoteAmount("")
    setQuoteNotes("")
    setQuoteDialogOpen(true)
  }

  function openAwardDialog(rfq: RequestForQuotation) {
    const defaultVendor =
      rfq.quotes.length > 0
        ? [...rfq.quotes].sort((a, b) => a.amount - b.amount)[0]!.vendorName
        : ""
    setAwardRfqId(rfq.id)
    setAwardVendor(defaultVendor)
    setAwardDialogOpen(true)
  }

  function onSubmitQuote(event: FormEvent) {
    event.preventDefault()
    if (!quoteRfqId) return
    const result = recordVendorQuote(store, quoteRfqId, {
      vendorName: quoteVendor,
      amount: parseNominalInput(quoteAmount) || 0,
      notes: quoteNotes,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Penawaran pemasok tercatat")
    setQuoteDialogOpen(false)
    setQuoteRfqId(null)
    if (editingId === quoteRfqId) {
      setForm((prev) => ({ ...prev, status: "received" }))
    }
  }

  function onSubmitAward(event: FormEvent) {
    event.preventDefault()
    if (!awardRfqId) return
    const result = awardRequestForQuotation(store, awardRfqId, awardVendor)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(`Dimenangkan ${awardVendor}`)
    setAwardDialogOpen(false)
    setAwardRfqId(null)
    if (editingId === awardRfqId) {
      setForm((prev) => ({ ...prev, status: "awarded" }))
    }
  }

  function onLinkPrChange(value: string) {
    setForm((prev) => {
      if (value === NONE_PR) {
        return { ...prev, prKey: NONE_PR }
      }
      const pr = approvedPrs.find((item) => prKeyFor(item) === value)
      if (!pr) return { ...prev, prKey: value }

      const shouldPrefillLines =
        !editingId &&
        prev.lines.every(
          (line) => !line.description.trim() && !line.id,
        )

      return {
        ...prev,
        prKey: value,
        currency: pr.currency,
        lines: shouldPrefillLines
          ? pr.lines.map((line) => ({
              key: `line_${Math.random().toString(36).slice(2, 9)}`,
              description: line.description,
              quantity: String(line.quantity),
              unit: line.unit,
            }))
          : prev.lines,
      }
    })
  }

  const rowActions = useLatestHandlers({ onDelete, onSend, onCancel })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<RequestForQuotation>(),
        columnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="RFQ #" />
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
        columnHelper.display({
          id: "pr",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="PR terkait" />
          ),
          cell: ({ row }) =>
            row.original.prNumber ? (
              <span className="font-medium tabular-nums">
                {row.original.prNumber}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            ),
        }),
        columnHelper.display({
          id: "invitees",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok diundang" />
          ),
          cell: ({ row }) => (
            <Badge variant="secondary" className="tabular-nums">
              {row.original.invitees.length}
            </Badge>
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
        columnHelper.accessor("dueDate", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jatuh tempo" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.dueDate)}
            </span>
          ),
        }),
        columnHelper.display({
          id: "quotes",
          header: () => (
            <span className="text-muted-foreground">Penawaran harga</span>
          ),
          cell: ({ row }) => (
            <Badge variant="outline" className="tabular-nums">
              {row.original.quotes.length}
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
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem onClick={() => openEdit(item)}>
                    {canEditRfq(item.status) ? "Edit" : "Lihat detail"}
                  </DropdownMenuItem>
                  {canSendRfq(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onSend(item.id)}>
                      <SendIcon className="size-3.5" />
                      Kirim
                    </DropdownMenuItem>
                  ) : null}
                  {canRecordQuote(item.status) ? (
                    <DropdownMenuItem onClick={() => openQuoteDialog(item)}>
                      <InboxIcon className="size-3.5" />
                      Catat penawaran
                    </DropdownMenuItem>
                  ) : null}
                  {canAwardRfq(item.status) ? (
                    <DropdownMenuItem onClick={() => openAwardDialog(item)}>
                      <TrophyIcon className="size-3.5" />
                      Pilih pemenang
                    </DropdownMenuItem>
                  ) : null}
                  {canCancelRfq(item.status) ? (
                    <DropdownMenuItem onClick={() => rowActions.onCancel(item.id)}>
                      <XCircleIcon className="size-3.5" />
                      Batal
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={item.status === "awarded"}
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
    [store.rfqs, rowActions],
  )

  const prSelectOptions = useMemo(() => {
    const map = new Map<string, PurchaseRequisition>()
    for (const pr of approvedPrs) {
      map.set(prKeyFor(pr), pr)
    }
    if (form.prKey !== NONE_PR && !map.has(form.prKey)) {
      const [prId, prNumber] = form.prKey.split("::")
      if (prId && prNumber) {
        map.set(form.prKey, {
          id: prId,
          number: prNumber,
          requester: "",
          department: "",
          date: "",
          status: "approved",
          currency: form.currency,
          lines: [],
          updatedAt: "",
        })
      }
    }
    return [...map.values()]
  }, [approvedPrs, form.prKey, form.currency])

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Request for Quotation", "Permintaan Penawaran ke Vendor")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx("Invite vendors, collect quotes, and award — stored offline in localStorage.", "Undang vendor, kumpulkan penawaran, dan tetapkan pemenang — tersimpan offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              RFQ baru
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <FileStackIcon className="size-3.5" />
                  Open RFQs
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.openCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  draf + terkirim + diterima
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ClipboardListIcon className="size-3.5" />
                  Menunggu penawaran
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.awaitingQuotesCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  terkirim, belum ada penawaran
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <CheckCircle2Icon className="size-3.5" />
                  Pemenang bulan ini
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.awardedThisMonthCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  ditutup dengan pemenang
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-col gap-3">
            <div>
              <h3 className="text-base font-semibold tracking-tight">
                Penawaran
              </h3>
              <p className="text-sm text-muted-foreground">
                Buka baris untuk melihat atau mengubah. Saat membuat, bisa ditautkan ke PR yang disetujui.
              </p>
            </div>
            <ResourceDataTable
              data={pageRows}
              columns={columns}
              searchValue={query}
              onSearchChange={setQuery}
              searchPlaceholder="Cari RFQ, PR, pemasok, barang…"
              initialPageSize={25}
              pageSizes={[10, 25, 50, 100]}
              manualPagination
              rowCount={filtered.length}
              pagination={pagination}
              onPaginationChange={setPagination}
              batchEntityName="RFQ"
              onBatchDelete={onBulkDelete}
              addLabel="RFQ baru"
              onAddClick={openCreate}
              filterSlot={
                <div className="flex flex-wrap items-center gap-2">
                  <DataTableFacetedFilter
                    title="Status"
                    options={RFQ_STATUSES}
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
              ? "Lihat permintaan penawaran"
              : "Ubah permintaan penawaran"
            : "Permintaan penawaran baru"
        }
        description={
          formReadOnly
            ? "Status terkirim dan setelahnya hanya bisa dilihat. Gunakan aksi untuk mencatat penawaran, memilih pemenang, atau membatalkan."
            : "Header, item, dan pemasok yang diundang. Simpan sebagai draf, lalu kirim ke pemasok."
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
            <CreateSheetSubmit form="rfq-form">
              <PlusIcon />
              {editingId ? "Simpan perubahan" : "Buat RFQ"}
            </CreateSheetSubmit>
          )
        }
      >
        <form id="rfq-form" className="grid gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="rfq-number">Nomor</Label>
              <Input
                id="rfq-number"
                value={form.number}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="RFQ-2006"
                disabled={formReadOnly}
              />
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

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="rfq-date">Tanggal</Label>
              <Input
                id="rfq-date"
                type="date"
                value={form.date}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, date: e.target.value }))
                }
                disabled={formReadOnly}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rfq-due">Jatuh tempo</Label>
              <Input
                id="rfq-due"
                type="date"
                value={form.dueDate}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, dueDate: e.target.value }))
                }
                disabled={formReadOnly}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label>PR terkait (opsional)</Label>
            <Select
              value={form.prKey}
              onValueChange={onLinkPrChange}
              disabled={formReadOnly}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Tidak ada" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_PR}>Tidak ada</SelectItem>
                {prSelectOptions.map((pr) => (
                  <SelectItem key={prKeyFor(pr)} value={prKeyFor(pr)}>
                    {pr.number}
                    {pr.department ? ` · ${pr.department}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
            <Label htmlFor="rfq-invitees">Pemasok undangan</Label>
            <Textarea
              id="rfq-invitees"
              value={form.inviteesText}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  inviteesText: e.target.value,
                }))
              }
              placeholder={"One vendor per line, e.g.\nTechSource Asia\nNova Hardware"}
              rows={3}
              disabled={formReadOnly}
            />
            <p className="text-xs text-muted-foreground">
              Pisahkan nama dengan baris baru atau koma.
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="rfq-notes">Catatan</Label>
            <Textarea
              id="rfq-notes"
              value={form.notes}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="Keterangan untuk pemasok (opsional)"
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
                <div className="grid grid-cols-2 gap-2">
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
                </div>
              </div>
            ))}
          </div>

          {editingRfq && editingRfq.quotes.length > 0 ? (
            <div className="grid gap-2">
              <Label>Penawaran tercatat</Label>
              <div className="grid gap-2">
                {editingRfq.quotes.map((quote) => (
                  <div
                    key={quote.id}
                    className={cn(
                      "flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm",
                      editingRfq.awardedVendor === quote.vendorName &&
                        "border-emerald-500/30 bg-emerald-500/5",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        {quote.vendorName}
                      </p>
                      {quote.notes ? (
                        <p className="text-xs text-muted-foreground">
                          {quote.notes}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 tabular-nums font-medium">
                      {formatRfqMoney(quote.amount, editingRfq.currency)}
                    </span>
                  </div>
                ))}
              </div>
              {editingRfq.awardedVendor ? (
                <p className="text-xs text-muted-foreground">
                  Dimenangkan {editingRfq.awardedVendor}
                </p>
              ) : null}
            </div>
          ) : null}

          {editingId ? (
            <div className="flex flex-wrap gap-2 border-t pt-3">
              {canSendRfq(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onSend(editingId)) {
                      setForm((prev) => ({ ...prev, status: "sent" }))
                    }
                  }}
                >
                  <SendIcon />
                  Kirim
                </Button>
              ) : null}
              {canRecordQuote(form.status) && editingRfq ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openQuoteDialog(editingRfq)}
                >
                  <InboxIcon />
                  Catat penawaran
                </Button>
              ) : null}
              {canAwardRfq(form.status) && editingRfq ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => openAwardDialog(editingRfq)}
                >
                  <TrophyIcon />
                  Pilih pemenang
                </Button>
              ) : null}
              {canCancelRfq(form.status) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (onCancel(editingId)) {
                      setForm((prev) => ({ ...prev, status: "cancelled" }))
                    }
                  }}
                >
                  <XCircleIcon />
                  Batal
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>
      </CreateSheet>

      <Dialog open={quoteDialogOpen} onOpenChange={setQuoteDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Catat penawaran pemasok</DialogTitle>
            <DialogDescription>
              {quoteTarget
                ? `Catat penawaran untuk ${quoteTarget.number}.`
                : "Catat penawaran pemasok."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onSubmitQuote}>
            <div className="grid gap-2">
              <Label>Pemasok</Label>
              <Select
                value={quoteVendor}
                onValueChange={setQuoteVendor}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih pemasok undangan" />
                </SelectTrigger>
                <SelectContent>
                  {(quoteTarget?.invitees ?? []).map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rfq-quote-amount">Jumlah</Label>
              <AmountInput
                id="rfq-quote-amount"
                value={quoteAmount}
                onValueChange={setQuoteAmount}
                placeholder="0"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rfq-quote-notes">Catatan</Label>
              <Textarea
                id="rfq-quote-notes"
                value={quoteNotes}
                onChange={(e) => setQuoteNotes(e.target.value)}
                placeholder="Opsional"
                rows={2}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setQuoteDialogOpen(false)}
              >
                Tutup
              </Button>
              <Button type="submit">Simpan penawaran</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={awardDialogOpen} onOpenChange={setAwardDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tetapkan pemenang RFQ</DialogTitle>
            <DialogDescription>
              {awardTarget
                ? `Pilih pemasok pemenang untuk ${awardTarget.number}.`
                : "Pilih pemasok pemenang."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onSubmitAward}>
            <div className="grid gap-2">
              <Label>Pemasok</Label>
              <Select value={awardVendor} onValueChange={setAwardVendor}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih penawaran" />
                </SelectTrigger>
                <SelectContent>
                  {(awardTarget?.quotes ?? []).map((quote) => (
                    <SelectItem
                      key={quote.id}
                      value={quote.vendorName}
                    >
                      {quote.vendorName} ·{" "}
                      {formatRfqMoney(
                        quote.amount,
                        awardTarget?.currency ?? form.currency,
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAwardDialogOpen(false)}
              >
                Tutup
              </Button>
              <Button type="submit">Pilih pemenang</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
