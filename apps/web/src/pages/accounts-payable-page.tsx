"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  AlertTriangleIcon,
  BanknoteIcon,
  CheckCircle2Icon,
  ClockIcon,
  EllipsisVerticalIcon,
  FileTextIcon,
  PauseCircleIcon,
  PlusIcon,
  ReceiptIcon,
  InboxIcon,
  UsersIcon,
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
  formatNominalDisplay,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import { VendorCombobox } from "@/components/vendor-combobox"
import {
  agingBucketLabel,
  AP_AGING_BUCKETS,
  AP_VENDOR_STATUSES,
  AP_DUE_SOON_DAYS,
  AP_BILL_STATUSES,
  buildVendorRows,
  AP_STORAGE_KEY,
  AP_UPDATED_EVENT,
  createApVendor,
  createApBill,
  vendorStatusLabel,
  daysPastDue,
  deleteApVendor,
  deleteApBill,
  deriveBillStatus,
  formatApMoney,
  billOutstanding,
  billStatusLabel,
  loadApStore,
  nextBillNumber,
  persistApStore,
  recordApPayment,
  isBillNumberTaken,
  sortBillsNewestFirst,
  summarizeAging,
  summarizePayables,
  updateApVendor,
  updateApBill,
  type ApVendor,
  type ApVendorRow,
  type ApVendorStatus,
  type ApBill,
  type ApBillStatus,
  type ApStore,
} from "@/lib/ap-store"
import {
  ensureApVendorFromMaster,
  ensureMasterVendorFromAp,
  syncVendorsWithAccountsPayable,
} from "@/lib/party-bridges"
import { findVendorByIdOrName } from "@/lib/vendor-store"
import { postApPaymentToGl, syncApBillToGl } from "@/lib/ops-gl-bridge"
import { postCashBankMovement } from "@/lib/cash-bank-posting"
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
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const vendorColumnHelper = createResourceColumnHelper<ApVendorRow>()
const billColumnHelper = createResourceColumnHelper<ApBill>()

type VendorFormState = {
  name: string
  email: string
  company: string
  status: ApVendorStatus
}

const EMPTY_VENDOR_FORM: VendorFormState = {
  name: "",
  email: "",
  company: "",
  status: "active",
}

type BillFormState = {
  number: string
  vendorId: string
  status: Exclude<ApBillStatus, "overdue">
  amount: string
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  memo: string
}

function emptyBillForm(
  currency: CurrencyCode,
  number = "",
): BillFormState {
  const today = businessDate(new Date())
  const due = new Date()
  due.setDate(due.getDate() + 30)
  return {
    number,
    vendorId: "",
    status: "draft",
    amount: "",
    currency,
    issueDate: today,
    dueDate: businessDate(due),
    memo: "",
  }
}

type ApPaymentFormState = {
  billId: string
  amount: string
  date: string
  memo: string
  method: "cash" | "bank"
}

function emptyApPaymentForm(billId = ""): ApPaymentFormState {
  return {
    billId,
    amount: "",
    date: businessDate(new Date()),
    memo: "",
    method: "cash",
  }
}

function VendorStatusBadge({ status }: { status: ApVendorStatus }) {
  if (status === "active") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {vendorStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
      <PauseCircleIcon className="size-3.5" />
      {vendorStatusLabel(status)}
    </Badge>
  )
}

function BillStatusBadge({ status }: { status: ApBillStatus }) {
  if (status === "paid") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {billStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "overdue") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <AlertTriangleIcon className="size-3.5" />
        {billStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "partial") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
      >
        <BanknoteIcon className="size-3.5" />
        {billStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "received") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <InboxIcon className="size-3.5" />
        {billStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {billStatusLabel(status)}
    </Badge>
  )
}

export function AccountsPayablePage() {
  const [store, setStore] = useState<ApStore>({
    vendors: [],
    bills: [],
    payments: [],
  })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(
    null,
  )
  const [activeTab, setActiveTab] = useState("vendors")

  const [vendorQuery, setVendorQuery] = useState("")
  const [vendorStatusFilters, setVendorStatusFilters] = useState<string[]>(
    [],
  )
  const [billQuery, setBillQuery] = useState("")
  const [billStatusFilters, setBillStatusFilters] = useState<string[]>(
    [],
  )
  const [vendorPagination, setVendorPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })
  const [billPagination, setBillPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })

  const [vendorSheetOpen, setVendorSheetOpen] = useState(false)
  const [editingVendorId, setEditingVendorId] = useState<string | null>(
    null,
  )
  const [vendorForm, setVendorForm] =
    useState<VendorFormState>(EMPTY_VENDOR_FORM)

  const [billSheetOpen, setBillSheetOpen] = useState(false)
  const [editingBillId, setEditingBillId] = useState<string | null>(null)
  const [billForm, setBillForm] = useState<BillFormState>(() =>
    emptyBillForm("USD"),
  )

  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentForm, setPaymentForm] = useState<ApPaymentFormState>(
    emptyApPaymentForm(),
  )

  useEffect(() => {
    const synced = syncVendorsWithAccountsPayable()
    const loaded = synced.ap
    setStore(loaded)
    setCurrencySettings(loadCurrencySettings())
    const first =
      loaded.vendors.find((vendor) => vendor.status === "active") ??
      loaded.vendors[0]
    if (first) setSelectedVendorId(first.id)
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshStore = () => setStore(loadApStore())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refreshCurrency()
      if (event.key === AP_STORAGE_KEY || event.key === null) refreshStore()
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener(AP_UPDATED_EVENT, refreshStore)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener(AP_UPDATED_EVENT, refreshStore)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const vendorById = useMemo(() => {
    const map = new Map<string, ApVendor>()
    for (const vendor of store.vendors) map.set(vendor.id, vendor)
    return map
  }, [store.vendors])

  const selectedVendor = useMemo(
    () =>
      store.vendors.find((vendor) => vendor.id === selectedVendorId) ??
      null,
    [store.vendors, selectedVendorId],
  )

  const payable = useMemo(
    () => summarizePayables(store.bills, currencySettings.code),
    [store.bills, currencySettings.code],
  )

  const aging = useMemo(
    () => summarizeAging(store.bills, currencySettings.code),
    [store.bills, currencySettings.code],
  )

  const vendorRows = useMemo(
    () => buildVendorRows(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const vendorQueryFiltered = useMemo(() => {
    const q = vendorQuery.trim().toLowerCase()
    if (!q) return vendorRows
    return vendorRows.filter(
      (vendor) =>
        vendor.name.toLowerCase().includes(q) ||
        (vendor.company?.toLowerCase().includes(q) ?? false) ||
        (vendor.email?.toLowerCase().includes(q) ?? false),
    )
  }, [vendorRows, vendorQuery])

  const vendorStatusFacets = useMemo(
    () =>
      computeFacetCounts(vendorQueryFiltered, (vendor) => vendor.status),
    [vendorQueryFiltered],
  )

  const filteredVendors = useMemo(
    () =>
      vendorQueryFiltered.filter((vendor) => {
        if (
          vendorStatusFilters.length > 0 &&
          !vendorStatusFilters.includes(vendor.status)
        ) {
          return false
        }
        return true
      }),
    [vendorQueryFiltered, vendorStatusFilters],
  )

  const vendorsFiltered =
    vendorQuery.trim().length > 0 || vendorStatusFilters.length > 0

  const billBase = useMemo(() => {
    const list = selectedVendorId
      ? store.bills.filter(
          (bill) => bill.vendorId === selectedVendorId,
        )
      : store.bills
    return sortBillsNewestFirst(list)
  }, [store.bills, selectedVendorId])

  const billQueryFiltered = useMemo(() => {
    const q = billQuery.trim().toLowerCase()
    if (!q) return billBase
    return billBase.filter((bill) => {
      const vendor = vendorById.get(bill.vendorId)
      const status = deriveBillStatus(bill)
      return (
        bill.number.toLowerCase().includes(q) ||
        (bill.memo?.toLowerCase().includes(q) ?? false) ||
        billStatusLabel(status).toLowerCase().includes(q) ||
        (vendor?.name.toLowerCase().includes(q) ?? false) ||
        (vendor?.company?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [billBase, billQuery, vendorById])

  const billStatusFacets = useMemo(
    () =>
      computeFacetCounts(billQueryFiltered, (bill) =>
        deriveBillStatus(bill),
      ),
    [billQueryFiltered],
  )

  const filteredBills = useMemo(
    () =>
      billQueryFiltered.filter((bill) => {
        if (billStatusFilters.length === 0) return true
        return billStatusFilters.includes(deriveBillStatus(bill))
      }),
    [billQueryFiltered, billStatusFilters],
  )

  const vendorPageRows = useMemo(
    () => pageSlice(filteredVendors, vendorPagination),
    [filteredVendors, vendorPagination],
  )
  const billPageRows = useMemo(
    () => pageSlice(filteredBills, billPagination),
    [filteredBills, billPagination],
  )

  const billsFiltered =
    billQuery.trim().length > 0 || billStatusFilters.length > 0

  const payableBills = useMemo(
    () =>
      store.bills.filter(
        (bill) =>
          bill.status !== "draft" && billOutstanding(bill) > 0,
      ),
    [store.bills],
  )

  const paymentBill = useMemo(
    () =>
      store.bills.find((bill) => bill.id === paymentForm.billId) ??
      null,
    [store.bills, paymentForm.billId],
  )

  function commitStore(next: ApStore) {
    setStore(next)
    persistApStore(next)
  }

  function selectVendor(id: string | null, options?: { switchToBills?: boolean }) {
    setSelectedVendorId(id)
    if (options?.switchToBills && id) {
      setActiveTab("bills")
    }
  }

  function resetVendorForm() {
    setVendorForm(EMPTY_VENDOR_FORM)
    setEditingVendorId(null)
  }

  function onVendorSheetOpenChange(open: boolean) {
    setVendorSheetOpen(open)
    if (!open) resetVendorForm()
  }

  function openCreateVendor() {
    resetVendorForm()
    setVendorSheetOpen(true)
  }

  function openEditVendor(vendor: ApVendor) {
    setEditingVendorId(vendor.id)
    setVendorForm({
      name: vendor.name,
      email: vendor.email ?? "",
      company: vendor.company ?? "",
      status: vendor.status,
    })
    setVendorSheetOpen(true)
  }

  function resetBillForm() {
    setBillForm(
      emptyBillForm(
        currencySettings.code,
        nextBillNumber(store.bills),
      ),
    )
    setEditingBillId(null)
  }

  function onBillSheetOpenChange(open: boolean) {
    setBillSheetOpen(open)
    if (!open) resetBillForm()
  }

  function openCreateBill(vendorId?: string) {
    const form = emptyBillForm(
      currencySettings.code,
      nextBillNumber(store.bills),
    )
    form.vendorId =
      vendorId ??
      selectedVendorId ??
      store.vendors.find((vendor) => vendor.status === "active")?.id ??
      ""
    setEditingBillId(null)
    setBillForm(form)
    setBillSheetOpen(true)
  }

  function openEditBill(bill: ApBill) {
    setEditingBillId(bill.id)
    setBillForm({
      number: bill.number,
      vendorId: bill.vendorId,
      status: bill.status,
      amount: formatNominalDisplay(bill.amount),
      currency: bill.currency,
      issueDate: bill.issueDate,
      dueDate: bill.dueDate,
      memo: bill.memo ?? "",
    })
    setBillSheetOpen(true)
  }

  function openPayment(billId?: string) {
    const targetId =
      billId ??
      payableBills.find(
        (bill) =>
          !selectedVendorId || bill.vendorId === selectedVendorId,
      )?.id ??
      payableBills[0]?.id ??
      ""
    const bill = store.bills.find((item) => item.id === targetId)
    setPaymentForm({
      ...emptyApPaymentForm(targetId),
      amount: bill ? formatNominalDisplay(billOutstanding(bill)) : "",
    })
    setPaymentOpen(true)
  }

  function onSaveVendor(event: FormEvent) {
    event.preventDefault()
    if (!vendorForm.name.trim()) {
      toast.error("Nama wajib diisi")
      return
    }

    if (editingVendorId) {
      const result = updateApVendor(store, editingVendorId, vendorForm)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      const apVendor = result.vendors.find((v) => v.id === editingVendorId)
      if (apVendor) ensureMasterVendorFromAp(apVendor)
      toast.success("Pemasok diperbarui (tersinkron ke Manajemen Vendor)")
    } else {
      const vendor = createApVendor(vendorForm)
      const next = {
        ...store,
        vendors: [vendor, ...store.vendors],
      }
      commitStore(next)
      ensureMasterVendorFromAp(vendor)
      setSelectedVendorId(vendor.id)
      toast.success("Pemasok ditambahkan ke Utang Usaha & Manajemen Vendor")
    }

    setVendorSheetOpen(false)
    resetVendorForm()
  }

  function onDeleteVendor(id: string) {
    const result = deleteApVendor(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    if (selectedVendorId === id) {
      setSelectedVendorId(result.vendors[0]?.id ?? null)
    }
    toast.success("Pemasok dihapus")
  }

  function onBulkDeleteVendors(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteApVendor(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    commitStore(next)
    if (selectedVendorId && ids.includes(selectedVendorId)) {
      setSelectedVendorId(next.vendors[0]?.id ?? null)
    }
    if (deleted > 0) toast.success(`${deleted} pemasok dihapus`)
    if (deleted < ids.length) toast.error(`${ids.length - deleted} pemasok dilewati (sudah diterima/dibayar atau punya dokumen aktif)`)
  }

  function onSaveBill(event: FormEvent) {
    event.preventDefault()
    if (!billForm.number.trim()) {
      toast.error("Nomor tagihan wajib diisi")
      return
    }
    if (!billForm.vendorId) {
      toast.error("Pilih pemasok")
      return
    }
    const amount = parseNominalInput(billForm.amount)
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Masukkan nominal yang valid")
      return
    }

    if (editingBillId) {
      const result = updateApBill(store, editingBillId, {
        number: billForm.number,
        vendorId: billForm.vendorId,
        status: billForm.status,
        amount,
        currency: billForm.currency,
        issueDate: billForm.issueDate,
        dueDate: billForm.dueDate,
        memo: billForm.memo,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      journalBill(result.bills.find((item) => item.id === editingBillId))
      toast.success("Tagihan diperbarui")
    } else {
      if (isBillNumberTaken(store, billForm.vendorId, billForm.number)) {
        toast.error(`Nomor tagihan ${billForm.number.trim()} sudah dipakai pemasok ini`)
        return
      }
      const bill = createApBill({
        number: billForm.number,
        vendorId: billForm.vendorId,
        status: billForm.status,
        amount,
        currency: billForm.currency,
        issueDate: billForm.issueDate,
        dueDate: billForm.dueDate,
        memo: billForm.memo,
      })
      commitStore({
        ...store,
        bills: [bill, ...store.bills],
      })
      setSelectedVendorId(bill.vendorId)
      journalBill(bill)
      toast.success("Tagihan dibuat")
    }

    setBillSheetOpen(false)
    resetBillForm()
  }

  function onDeleteBill(id: string) {
    const result = deleteApBill(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Tagihan dihapus")
  }

  function onBulkDeleteBills(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteApBill(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    commitStore(next)
    if (deleted > 0) toast.success(`${deleted} tagihan dihapus`)
    if (deleted < ids.length) toast.error(`${ids.length - deleted} tagihan dilewati (sudah diterima/dibayar atau punya dokumen aktif)`)
  }

  /** #226: manual (non-GR) bills book Beban Lain-lain / Utang Usaha at their current amount. */
  function journalBill(bill: ApBill | undefined) {
    if (!bill) return
    const gl = syncApBillToGl(bill)
    if (!gl.ok) toast.error(`Tagihan disimpan, tetapi jurnal GL gagal: ${gl.error}`)
  }

  function onMarkReceived(bill: ApBill) {
    if (bill.status !== "draft") return
    const result = updateApBill(store, bill.id, { status: "received" })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    journalBill(result.bills.find((item) => item.id === bill.id))
    toast.success("Tagihan ditandai diterima")
  }

  function onConfirmPayment(event: FormEvent) {
    event.preventDefault()
    const amount = parseNominalInput(paymentForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Masukkan nominal yang valid")
      return
    }
    const result = recordApPayment(store, {
      billId: paymentForm.billId,
      amount,
      date: paymentForm.date,
      memo: paymentForm.memo,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    // #194: settle Utang Usaha against Kas in the GL (idempotent per payment id).
    const payment = result.payments[0]
    const bill = result.bills.find((item) => item.id === paymentForm.billId)
    if (payment && bill) {
      // #226: older manual bills had no Utang journal yet — book it before settling it.
      journalBill(bill)
      const gl = postApPaymentToGl({
        paymentId: payment.id,
        billNumber: bill.number,
        amount: payment.amount,
        paidFromKind: paymentForm.method,
        date: payment.date,
      })
      if (!gl.ok) toast.error(`Pembayaran dicatat, tetapi jurnal GL gagal: ${gl.error}`)
      const cb = postCashBankMovement({
        kind: paymentForm.method,
        direction: "out",
        amount: payment.amount,
        ref: `AP-PAY ${payment.id}`,
        memo: `Bayar tagihan pemasok · ${bill.number}`,
        date: payment.date,
      })
      if (!cb.ok) toast.message(cb.error)
    }
    setPaymentOpen(false)
    toast.success("Pembayaran dicatat")
  }

  const rowActions2 = useLatestHandlers({ onDeleteVendor, openCreateBill })
  const vendorColumns = useMemo(
    () =>
      vendorColumnHelper.columns([
        ...resourceBaseColumns<ApVendorRow>(),
        vendorColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="flex min-w-0 flex-col gap-0.5 text-left"
              onClick={() =>
                selectVendor(row.original.id, { switchToBills: true })
              }
            >
              <span className="font-medium">{row.original.name}</span>
              <span className="text-xs text-muted-foreground">
                {row.original.company || row.original.email || "—"}
              </span>
            </button>
          ),
          enableHiding: false,
        }),
        vendorColumnHelper.accessor("outstanding", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Belum dibayar" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatApMoney(row.original.outstanding, currencySettings.code)}
            </span>
          ),
        }),
        vendorColumnHelper.accessor("overdue", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jatuh tempo lewat" />
          ),
          cell: ({ row }) => (
            <span
              className={cn(
                "tabular-nums font-medium",
                row.original.overdue > 0 && "text-destructive",
              )}
            >
              {formatApMoney(row.original.overdue, currencySettings.code)}
            </span>
          ),
        }),
        vendorColumnHelper.accessor("openBills", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Terbuka" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.openBills}
            </span>
          ),
        }),
        vendorColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <VendorStatusBadge status={row.original.status} />
          ),
        }),
        vendorColumnHelper.display({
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
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  onClick={() =>
                    selectVendor(row.original.id, { switchToBills: true })
                  }
                >
                  Lihat tagihan
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions2.openCreateBill(row.original.id)}
                >
                  Tagihan baru
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openEditVendor(row.original)}>
                  Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions2.onDeleteVendor(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [currencySettings.code, store.vendors, store.bills, rowActions2],
  )

  const rowActions = useLatestHandlers({ onDeleteBill, onMarkReceived, openPayment })
  const billColumns = useMemo(
    () =>
      billColumnHelper.columns([
        ...resourceBaseColumns<ApBill>(),
        billColumnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tagihan" />
          ),
          cell: ({ row }) => (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{row.original.number}</span>
              <span className="text-xs text-muted-foreground">
                {row.original.memo || "—"}
              </span>
            </div>
          ),
          enableHiding: false,
        }),
        billColumnHelper.accessor("vendorId", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemasok" />
          ),
          cell: ({ row }) => {
            const vendor = vendorById.get(row.original.vendorId)
            return (
              <button
                type="button"
                className="text-left font-medium hover:underline"
                onClick={() => selectVendor(row.original.vendorId)}
              >
                {vendor?.name ?? "Tidak diketahui"}
              </button>
            )
          },
        }),
        billColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <BillStatusBadge status={deriveBillStatus(row.original)} />
          ),
        }),
        billColumnHelper.accessor("amount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jumlah" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatApMoney(row.original.amount, row.original.currency)}
            </span>
          ),
        }),
        billColumnHelper.display({
          id: "outstanding",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Saldo" />
          ),
          cell: ({ row }) => {
            const outstanding = billOutstanding(row.original)
            return (
              <span
                className={cn(
                  "tabular-nums font-medium",
                  outstanding > 0 &&
                    deriveBillStatus(row.original) === "overdue" &&
                    "text-destructive",
                )}
              >
                {formatApMoney(outstanding, row.original.currency)}
              </span>
            )
          },
        }),
        billColumnHelper.accessor("dueDate", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jatuh tempo" />
          ),
          cell: ({ row }) => {
            const days = daysPastDue(row.original.dueDate)
            const outstanding = billOutstanding(row.original)
            return (
              <div className="flex flex-col gap-0.5">
                <span className="tabular-nums text-muted-foreground">
                  {formatTanggal(row.original.dueDate)}
                </span>
                {outstanding > 0 && row.original.status !== "draft" ? (
                  <span
                    className={cn(
                      "text-xs",
                      days > 0
                        ? "text-destructive"
                        : days >= -AP_DUE_SOON_DAYS
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-muted-foreground",
                    )}
                  >
                    {days > 0
                      ? `Lewat ${days} hari`
                      : days === 0
                        ? "Jatuh tempo hari ini"
                        : `In ${Math.abs(days)}d`}
                  </span>
                ) : null}
              </div>
            )
          },
        }),
        billColumnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const outstanding = billOutstanding(row.original)
            const canPay =
              row.original.status !== "draft" && outstanding > 0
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
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuItem
                    onClick={() => openEditBill(row.original)}
                  >
                    Edit
                  </DropdownMenuItem>
                  {row.original.status === "draft" ? (
                    <DropdownMenuItem
                      onClick={() => rowActions.onMarkReceived(row.original)}
                    >
                      Tandai diterima
                    </DropdownMenuItem>
                  ) : null}
                  {canPay ? (
                    <DropdownMenuItem
                      onClick={() => rowActions.openPayment(row.original.id)}
                    >
                      Catat pembayaran
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => rowActions.onDeleteBill(row.original.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [vendorById, store.bills, rowActions],
  )

  const selectedVendorRow = filteredVendors.find(
    (vendor) => vendor.id === selectedVendorId,
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Utang Usaha
              </h2>
              <p className="text-sm text-muted-foreground">
                Saldo pemasok, tagihan, dan pembayaran.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openPayment()}
                disabled={payableBills.length === 0}
              >
                <BanknoteIcon />
                Catat pembayaran
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openCreateVendor()}
              >
                <UsersIcon />
                Tambah pemasok
              </Button>
              <Button size="sm" onClick={() => openCreateBill()}>
                <PlusIcon />
                Tagihan baru
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total utang
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(payable.totalPayable, {
                    code: payable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {payable.openBillCount} terbuka · {payable.currency}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <AlertTriangleIcon className="size-3.5" />
                  Jatuh tempo lewat
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums text-destructive">
                  {formatMoney(payable.overdue, {
                    code: payable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge
                  variant="outline"
                  className="border-destructive/30 text-destructive"
                >
                  {payable.overdueBillCount} tagihan
                  
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ClockIcon className="size-3.5" />
                  Segera jatuh tempo
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(payable.dueSoon, {
                    code: payable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  Dalam {AP_DUE_SOON_DAYS} hari · {payable.currency}
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-4">
            {AP_AGING_BUCKETS.map((bucket) => (
              <div
                key={bucket.value}
                className="rounded-xl border bg-card p-4"
              >
                <p className="text-xs font-medium text-muted-foreground">
                  {agingBucketLabel(bucket.value)}
                </p>
                <p className="mt-2 text-lg font-semibold tabular-nums tracking-tight">
                  {formatMoney(aging[bucket.value], {
                    code: currencySettings.code,
                    locale: currencySettings.locale,
                  })}
                </p>
              </div>
            ))}
          </div>

          {selectedVendor ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
              <span className="text-sm text-muted-foreground">Dipilih:</span>
              <span className="text-sm font-medium">
                {selectedVendor.name}
              </span>
              {selectedVendorRow ? (
                <span className="text-sm tabular-nums text-muted-foreground">
                  {formatApMoney(
                    selectedVendorRow.outstanding,
                    currencySettings.code,
                  )}{" "}
                  belum dibayar
                </span>
              ) : null}
              <div className="ml-auto flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openCreateBill(selectedVendor.id)}
                >
                  <ReceiptIcon />
                  Tagihan baru
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openEditVendor(selectedVendor)}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => selectVendor(null)}
                >
                  Bersihkan
                </Button>
              </div>
            </div>
          ) : null}

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="min-w-0 gap-4"
          >
            <TabsList
              variant="line"
              className="w-full justify-start"
            >
              <TabsTrigger value="vendors">
                Pemasok
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredVendors.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="bills">
                Tagihan
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredBills.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="vendors" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Pemasok
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Utang berjalan dan yang lewat jatuh tempo dalam mata uang toko ({currencySettings.code}).
                  </p>
                </div>
                <ResourceDataTable
                  data={vendorPageRows}
                  columns={vendorColumns}
                  searchValue={vendorQuery}
                  onSearchChange={setVendorQuery}
                  searchPlaceholder="Cari nama, perusahaan, email…"
                  batchEntityName="pemasok"
                  onBatchDelete={onBulkDeleteVendors}
                  addLabel="Tambah pemasok"
                  onAddClick={openCreateVendor}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredVendors.length}
                  pagination={vendorPagination}
                  onPaginationChange={setVendorPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={AP_VENDOR_STATUSES}
                        value={vendorStatusFilters}
                        onValueChange={setVendorStatusFilters}
                        facets={vendorStatusFacets}
                      />
                      {vendorsFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setVendorQuery("")
                            setVendorStatusFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="bills" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">
                      Tagihan
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {selectedVendor
                        ? `Tagihan untuk ${selectedVendor.name}.`
                        : "Semua tagihan pemasok dan status pembayarannya."}
                    </p>
                  </div>
                  {selectedVendorId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => selectVendor(null)}
                    >
                      Tampilkan semua pemasok
                    </Button>
                  ) : null}
                </div>
                <ResourceDataTable
                  data={billPageRows}
                  columns={billColumns}
                  searchValue={billQuery}
                  onSearchChange={setBillQuery}
                  searchPlaceholder="Cari tagihan, pemasok, memo…"
                  batchEntityName="tagihan"
                  onBatchDelete={onBulkDeleteBills}
                  addLabel="Tagihan baru"
                  onAddClick={() => openCreateBill()}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredBills.length}
                  pagination={billPagination}
                  onPaginationChange={setBillPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={AP_BILL_STATUSES}
                        value={billStatusFilters}
                        onValueChange={setBillStatusFilters}
                        facets={billStatusFacets}
                      />
                      {billsFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setBillQuery("")
                            setBillStatusFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={vendorSheetOpen}
        onOpenChange={onVendorSheetOpenChange}
        title={editingVendorId ? "Ubah pemasok" : "Pemasok baru"}
        description="Pemasok utang tersinkron ke Manajemen Vendor. Saldo dari tagihan yang belum lunas."
        footer={
          <CreateSheetSubmit form="ap-vendor-form">
            <PlusIcon />
            {editingVendorId ? "Simpan perubahan" : "Tambah pemasok"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="ap-vendor-form"
          className="grid gap-4"
          onSubmit={onSaveVendor}
        >
          <div className="grid gap-2">
            <Label htmlFor="ap-vendor-name">Nama</Label>
            <Input
              id="ap-vendor-name"
              value={vendorForm.name}
              onChange={(e) =>
                setVendorForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. Rina Wulandari"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ap-vendor-company">Perusahaan</Label>
            <Input
              id="ap-vendor-company"
              value={vendorForm.company}
              onChange={(e) =>
                setVendorForm((prev) => ({
                  ...prev,
                  company: e.target.value,
                }))
              }
              placeholder="mis. CV Sumber Kertas"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ap-vendor-email">Email</Label>
            <Input
              id="ap-vendor-email"
              type="email"
              value={vendorForm.email}
              onChange={(e) =>
                setVendorForm((prev) => ({ ...prev, email: e.target.value }))
              }
              placeholder="billing@example.com"
            />
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={vendorForm.status}
              onValueChange={(value) =>
                setVendorForm((prev) => ({
                  ...prev,
                  status: value as ApVendorStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {AP_VENDOR_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </form>
      </CreateSheet>

      <CreateSheet
        open={billSheetOpen}
        onOpenChange={onBillSheetOpenChange}
        title={editingBillId ? "Ubah tagihan" : "Tagihan baru"}
        description={
          editingBillId
            ? "Perbarui detail tagihan. Pembayaran dicatat terpisah."
            : "Buat tagihan pemasok di buku utang."
        }
        footer={
          <CreateSheetSubmit form="ap-bill-form">
            <PlusIcon />
            {editingBillId ? "Simpan perubahan" : "Buat tagihan"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="ap-bill-form"
          className="grid gap-4"
          onSubmit={onSaveBill}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="ap-bill-number">Nomor</Label>
              <Input
                id="ap-bill-number"
                value={billForm.number}
                onChange={(e) =>
                  setBillForm((prev) => ({
                    ...prev,
                    number: e.target.value,
                  }))
                }
                placeholder="BILL-2009"
              />
            </div>
            <div className="grid gap-2">
              <Label>Status</Label>
              <Select
                value={billForm.status}
                onValueChange={(value) =>
                  setBillForm((prev) => ({
                    ...prev,
                    status: value as Exclude<ApBillStatus, "overdue">,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {AP_BILL_STATUSES.filter(
                    (status) => status.value !== "overdue",
                  ).map((status) => (
                    <SelectItem key={status.value} value={status.value}>
                      {status.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Pemasok</Label>
            <VendorCombobox
              value={{
                vendorId:
                  findVendorByIdOrName(
                    vendorById.get(billForm.vendorId)?.name ?? "",
                  )?.id ?? "",
                name: vendorById.get(billForm.vendorId)?.name ?? "",
              }}
              onValueChange={(next) => {
                const master =
                  findVendorByIdOrName(next.vendorId) ??
                  findVendorByIdOrName(next.name)
                if (!master) return
                const linked = ensureApVendorFromMaster(master, store)
                setStore(linked.store)
                setBillForm((prev) => ({ ...prev, vendorId: linked.vendor.id }))
              }}
              placeholder="Pilih atau buat pemasok (Manajemen Vendor)"
              allowCreate
            />
            <p className="text-muted-foreground text-xs">
              Terhubung ke Manajemen Vendor. Pemasok baru juga masuk master pembelian.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="ap-bill-amount">Jumlah</Label>
              <AmountInput
                id="ap-bill-amount"
                value={billForm.amount}
                onValueChange={(amount) =>
                  setBillForm((prev) => ({
                    ...prev,
                    amount,
                  }))
                }
                placeholder="0"
              />
            </div>
            <div className="grid gap-2">
              <Label>Mata uang</Label>
              <Select
                value={billForm.currency}
                onValueChange={(value) =>
                  setBillForm((prev) => ({
                    ...prev,
                    currency: value as CurrencyCode,
                  }))
                }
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
              <Label htmlFor="ap-bill-issue">Tanggal terbit</Label>
              <Input
                id="ap-bill-issue"
                type="date"
                value={billForm.issueDate}
                onChange={(e) =>
                  setBillForm((prev) => ({
                    ...prev,
                    issueDate: e.target.value,
                  }))
                }
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ap-bill-due">Jatuh tempo</Label>
              <Input
                id="ap-bill-due"
                type="date"
                value={billForm.dueDate}
                onChange={(e) =>
                  setBillForm((prev) => ({
                    ...prev,
                    dueDate: e.target.value,
                  }))
                }
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ap-bill-memo">Memo</Label>
            <Textarea
              id="ap-bill-memo"
              value={billForm.memo}
              onChange={(e) =>
                setBillForm((prev) => ({ ...prev, memo: e.target.value }))
              }
              placeholder="Catatan opsional"
              rows={3}
            />
          </div>
        </form>
      </CreateSheet>

      <Dialog
        open={paymentOpen}
        onOpenChange={(open) => {
          if (!open) setPaymentOpen(false)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Catat pembayaran</DialogTitle>
            <DialogDescription>
              Catat pembayaran atas tagihan terbuka. Mengurangi saldo utang.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onConfirmPayment}>
            <div className="grid gap-2">
              <Label>Tagihan</Label>
              <Select
                value={paymentForm.billId}
                onValueChange={(value) => {
                  const bill = store.bills.find(
                    (item) => item.id === value,
                  )
                  setPaymentForm((prev) => ({
                    ...prev,
                    billId: value,
                    amount: bill
                      ? formatNominalDisplay(billOutstanding(bill))
                      : prev.amount,
                  }))
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih tagihan" />
                </SelectTrigger>
                <SelectContent>
                  {payableBills.map((bill) => {
                    const vendor = vendorById.get(bill.vendorId)
                    return (
                      <SelectItem key={bill.id} value={bill.id}>
                        {bill.number} · {vendor?.name ?? "Tidak diketahui"} (
                        {formatApMoney(
                          billOutstanding(bill),
                          bill.currency,
                        )}
                        )
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
            {paymentBill ? (
              <p className="text-sm text-muted-foreground">
                Belum dibayar{" "}
                <span className="font-medium text-foreground">
                  {formatApMoney(
                    billOutstanding(paymentBill),
                    paymentBill.currency,
                  )}
                </span>
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="ap-pay-amount">Jumlah</Label>
                <AmountInput
                  id="ap-pay-amount"
                  value={paymentForm.amount}
                  onValueChange={(amount) =>
                    setPaymentForm((prev) => ({
                      ...prev,
                      amount,
                    }))
                  }
                  placeholder="0"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ap-pay-date">Tanggal</Label>
                <Input
                  id="ap-pay-date"
                  type="date"
                  value={paymentForm.date}
                  onChange={(e) =>
                    setPaymentForm((prev) => ({
                      ...prev,
                      date: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Dibayar dari</Label>
              <Select
                value={paymentForm.method}
                onValueChange={(value) =>
                  setPaymentForm((prev) => ({ ...prev, method: value as "cash" | "bank" }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Kas</SelectItem>
                  <SelectItem value="bank">Bank</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ap-pay-memo">Memo</Label>
              <Textarea
                id="ap-pay-memo"
                value={paymentForm.memo}
                onChange={(e) =>
                  setPaymentForm((prev) => ({
                    ...prev,
                    memo: e.target.value,
                  }))
                }
                placeholder="Catatan opsional"
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPaymentOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit">Catat pembayaran</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
