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
  SendIcon,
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
import { CustomerCombobox } from "@/components/customer-combobox"
import {
  agingBucketLabel,
  AR_AGING_BUCKETS,
  AR_CUSTOMER_STATUSES,
  AR_DUE_SOON_DAYS,
  AR_INVOICE_STATUSES,
  buildCustomerRows,
  AR_STORAGE_KEY,
  AR_UPDATED_EVENT,
  createArCustomer,
  createArInvoice,
  customerStatusLabel,
  daysPastDue,
  deleteArCustomer,
  deleteArInvoice,
  deriveInvoiceStatus,
  formatArMoney,
  invoiceOutstanding,
  invoiceStatusLabel,
  loadArStore,
  nextInvoiceNumber,
  persistArStore,
  recordArPayment,
  isInvoiceNumberTaken,
  sortInvoicesNewestFirst,
  summarizeAging,
  summarizeReceivables,
  updateArCustomer,
  updateArInvoice,
  type ArCustomer,
  type ArCustomerRow,
  type ArCustomerStatus,
  type ArInvoice,
  type ArInvoiceStatus,
  type ArStore,
} from "@/lib/ar-store"
import {
  ensureArCustomerFromMaster,
  ensureMasterCustomerFromAr,
  syncCustomersFromMembers,
  syncCustomersWithAccountsReceivable,
} from "@/lib/party-bridges"
import { loadCustomerStore } from "@/lib/customer-store"
import { postArReceiptToGl, syncArInvoiceToGl } from "@/lib/ops-gl-bridge"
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

const customerColumnHelper = createResourceColumnHelper<ArCustomerRow>()
const invoiceColumnHelper = createResourceColumnHelper<ArInvoice>()

type CustomerFormState = {
  name: string
  email: string
  company: string
  status: ArCustomerStatus
}

const EMPTY_CUSTOMER_FORM: CustomerFormState = {
  name: "",
  email: "",
  company: "",
  status: "active",
}

type InvoiceFormState = {
  number: string
  customerId: string
  status: Exclude<ArInvoiceStatus, "overdue">
  amount: string
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  memo: string
}

function emptyInvoiceForm(
  currency: CurrencyCode,
  number = "",
): InvoiceFormState {
  const today = businessDate(new Date())
  const due = new Date()
  due.setDate(due.getDate() + 30)
  return {
    number,
    customerId: "",
    status: "draft",
    amount: "",
    currency,
    issueDate: today,
    dueDate: businessDate(due),
    memo: "",
  }
}

type PaymentFormState = {
  invoiceId: string
  amount: string
  date: string
  memo: string
  method: "cash" | "bank"
}

function emptyPaymentForm(invoiceId = ""): PaymentFormState {
  return {
    invoiceId,
    amount: "",
    date: businessDate(new Date()),
    memo: "",
    method: "cash",
  }
}

function CustomerStatusBadge({ status }: { status: ArCustomerStatus }) {
  if (status === "active") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {customerStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
      <PauseCircleIcon className="size-3.5" />
      {customerStatusLabel(status)}
    </Badge>
  )
}

function InvoiceStatusBadge({ status }: { status: ArInvoiceStatus }) {
  if (status === "paid") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {invoiceStatusLabel(status)}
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
        {invoiceStatusLabel(status)}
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
        {invoiceStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "sent") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <SendIcon className="size-3.5" />
        {invoiceStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {invoiceStatusLabel(status)}
    </Badge>
  )
}

export function AccountsReceivablePage() {
  const [store, setStore] = useState<ArStore>({
    customers: [],
    invoices: [],
    payments: [],
  })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    null,
  )
  const [activeTab, setActiveTab] = useState("customers")

  const [customerQuery, setCustomerQuery] = useState("")
  const [customerStatusFilters, setCustomerStatusFilters] = useState<string[]>(
    [],
  )
  const [invoiceQuery, setInvoiceQuery] = useState("")
  const [invoiceStatusFilters, setInvoiceStatusFilters] = useState<string[]>(
    [],
  )
  const [customerPagination, setCustomerPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })
  const [invoicePagination, setInvoicePagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })

  const [customerSheetOpen, setCustomerSheetOpen] = useState(false)
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(
    null,
  )
  const [customerForm, setCustomerForm] =
    useState<CustomerFormState>(EMPTY_CUSTOMER_FORM)

  const [invoiceSheetOpen, setInvoiceSheetOpen] = useState(false)
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null)
  const [invoiceForm, setInvoiceForm] = useState<InvoiceFormState>(() =>
    emptyInvoiceForm("USD"),
  )

  const [paymentOpen, setPaymentOpen] = useState(false)
  const [paymentForm, setPaymentForm] = useState<PaymentFormState>(
    emptyPaymentForm(),
  )

  useEffect(() => {
    syncCustomersFromMembers()
    const synced = syncCustomersWithAccountsReceivable()
    const loaded = synced.ar
    setStore(loaded)
    setCurrencySettings(loadCurrencySettings())
    const first =
      loaded.customers.find((customer) => customer.status === "active") ??
      loaded.customers[0]
    if (first) setSelectedCustomerId(first.id)
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshStore = () => setStore(loadArStore())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refreshCurrency()
      if (event.key === AR_STORAGE_KEY || event.key === null) refreshStore()
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener(AR_UPDATED_EVENT, refreshStore)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener(AR_UPDATED_EVENT, refreshStore)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const customerById = useMemo(() => {
    const map = new Map<string, ArCustomer>()
    for (const customer of store.customers) map.set(customer.id, customer)
    return map
  }, [store.customers])

  const selectedCustomer = useMemo(
    () =>
      store.customers.find((customer) => customer.id === selectedCustomerId) ??
      null,
    [store.customers, selectedCustomerId],
  )

  const receivable = useMemo(
    () => summarizeReceivables(store.invoices, currencySettings.code),
    [store.invoices, currencySettings.code],
  )

  const aging = useMemo(
    () => summarizeAging(store.invoices, currencySettings.code),
    [store.invoices, currencySettings.code],
  )

  const customerRows = useMemo(
    () => buildCustomerRows(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const customerQueryFiltered = useMemo(() => {
    const q = customerQuery.trim().toLowerCase()
    if (!q) return customerRows
    return customerRows.filter(
      (customer) =>
        customer.name.toLowerCase().includes(q) ||
        (customer.company?.toLowerCase().includes(q) ?? false) ||
        (customer.email?.toLowerCase().includes(q) ?? false),
    )
  }, [customerRows, customerQuery])

  const customerStatusFacets = useMemo(
    () =>
      computeFacetCounts(customerQueryFiltered, (customer) => customer.status),
    [customerQueryFiltered],
  )

  const filteredCustomers = useMemo(
    () =>
      customerQueryFiltered.filter((customer) => {
        if (
          customerStatusFilters.length > 0 &&
          !customerStatusFilters.includes(customer.status)
        ) {
          return false
        }
        return true
      }),
    [customerQueryFiltered, customerStatusFilters],
  )

  const customersFiltered =
    customerQuery.trim().length > 0 || customerStatusFilters.length > 0

  const invoiceBase = useMemo(() => {
    const list = selectedCustomerId
      ? store.invoices.filter(
          (invoice) => invoice.customerId === selectedCustomerId,
        )
      : store.invoices
    return sortInvoicesNewestFirst(list)
  }, [store.invoices, selectedCustomerId])

  const invoiceQueryFiltered = useMemo(() => {
    const q = invoiceQuery.trim().toLowerCase()
    if (!q) return invoiceBase
    return invoiceBase.filter((invoice) => {
      const customer = customerById.get(invoice.customerId)
      const status = deriveInvoiceStatus(invoice)
      return (
        invoice.number.toLowerCase().includes(q) ||
        (invoice.memo?.toLowerCase().includes(q) ?? false) ||
        invoiceStatusLabel(status).toLowerCase().includes(q) ||
        (customer?.name.toLowerCase().includes(q) ?? false) ||
        (customer?.company?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [invoiceBase, invoiceQuery, customerById])

  const invoiceStatusFacets = useMemo(
    () =>
      computeFacetCounts(invoiceQueryFiltered, (invoice) =>
        deriveInvoiceStatus(invoice),
      ),
    [invoiceQueryFiltered],
  )

  const filteredInvoices = useMemo(
    () =>
      invoiceQueryFiltered.filter((invoice) => {
        if (invoiceStatusFilters.length === 0) return true
        return invoiceStatusFilters.includes(deriveInvoiceStatus(invoice))
      }),
    [invoiceQueryFiltered, invoiceStatusFilters],
  )

  const customerPageRows = useMemo(
    () => pageSlice(filteredCustomers, customerPagination),
    [filteredCustomers, customerPagination],
  )
  const invoicePageRows = useMemo(
    () => pageSlice(filteredInvoices, invoicePagination),
    [filteredInvoices, invoicePagination],
  )

  const invoicesFiltered =
    invoiceQuery.trim().length > 0 || invoiceStatusFilters.length > 0

  const payableInvoices = useMemo(
    () =>
      store.invoices.filter(
        (invoice) =>
          invoice.status !== "draft" && invoiceOutstanding(invoice) > 0,
      ),
    [store.invoices],
  )

  const paymentInvoice = useMemo(
    () =>
      store.invoices.find((invoice) => invoice.id === paymentForm.invoiceId) ??
      null,
    [store.invoices, paymentForm.invoiceId],
  )

  function commitStore(next: ArStore) {
    setStore(next)
    persistArStore(next)
  }

  function selectCustomer(id: string | null, options?: { switchToInvoices?: boolean }) {
    setSelectedCustomerId(id)
    if (options?.switchToInvoices && id) {
      setActiveTab("invoices")
    }
  }

  function resetCustomerForm() {
    setCustomerForm(EMPTY_CUSTOMER_FORM)
    setEditingCustomerId(null)
  }

  function onCustomerSheetOpenChange(open: boolean) {
    setCustomerSheetOpen(open)
    if (!open) resetCustomerForm()
  }

  function openCreateCustomer() {
    resetCustomerForm()
    setCustomerSheetOpen(true)
  }

  function openEditCustomer(customer: ArCustomer) {
    setEditingCustomerId(customer.id)
    setCustomerForm({
      name: customer.name,
      email: customer.email ?? "",
      company: customer.company ?? "",
      status: customer.status,
    })
    setCustomerSheetOpen(true)
  }

  function resetInvoiceForm() {
    setInvoiceForm(
      emptyInvoiceForm(
        currencySettings.code,
        nextInvoiceNumber(store.invoices),
      ),
    )
    setEditingInvoiceId(null)
  }

  function onInvoiceSheetOpenChange(open: boolean) {
    setInvoiceSheetOpen(open)
    if (!open) resetInvoiceForm()
  }

  function openCreateInvoice(customerId?: string) {
    const form = emptyInvoiceForm(
      currencySettings.code,
      nextInvoiceNumber(store.invoices),
    )
    form.customerId =
      customerId ??
      selectedCustomerId ??
      store.customers.find((customer) => customer.status === "active")?.id ??
      ""
    setEditingInvoiceId(null)
    setInvoiceForm(form)
    setInvoiceSheetOpen(true)
  }

  function openEditInvoice(invoice: ArInvoice) {
    setEditingInvoiceId(invoice.id)
    setInvoiceForm({
      number: invoice.number,
      customerId: invoice.customerId,
      status: invoice.status,
      amount: formatNominalDisplay(invoice.amount),
      currency: invoice.currency,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      memo: invoice.memo ?? "",
    })
    setInvoiceSheetOpen(true)
  }

  function openPayment(invoiceId?: string) {
    const targetId =
      invoiceId ??
      payableInvoices.find(
        (invoice) =>
          !selectedCustomerId || invoice.customerId === selectedCustomerId,
      )?.id ??
      payableInvoices[0]?.id ??
      ""
    const invoice = store.invoices.find((item) => item.id === targetId)
    setPaymentForm({
      ...emptyPaymentForm(targetId),
      amount: invoice ? formatNominalDisplay(invoiceOutstanding(invoice)) : "",
    })
    setPaymentOpen(true)
  }

  function onSaveCustomer(event: FormEvent) {
    event.preventDefault()
    if (!customerForm.name.trim()) {
      toast.error("Nama wajib diisi")
      return
    }

    if (editingCustomerId) {
      const result = updateArCustomer(store, editingCustomerId, customerForm)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      const arCustomer = result.customers.find((c) => c.id === editingCustomerId)
      if (arCustomer) ensureMasterCustomerFromAr(arCustomer)
      toast.success("Pelanggan diperbarui (tersinkron ke Manajemen Pelanggan)")
    } else {
      const customer = createArCustomer(customerForm)
      commitStore({
        ...store,
        customers: [customer, ...store.customers],
      })
      ensureMasterCustomerFromAr(customer)
      setSelectedCustomerId(customer.id)
      toast.success("Pelanggan ditambahkan ke Piutang & Manajemen Pelanggan")
    }

    setCustomerSheetOpen(false)
    resetCustomerForm()
  }

  function onDeleteCustomer(id: string) {
    const result = deleteArCustomer(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    if (selectedCustomerId === id) {
      setSelectedCustomerId(result.customers[0]?.id ?? null)
    }
    toast.success("Pelanggan dihapus")
  }

  function onBulkDeleteCustomers(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteArCustomer(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    commitStore(next)
    if (selectedCustomerId && ids.includes(selectedCustomerId)) {
      setSelectedCustomerId(next.customers[0]?.id ?? null)
    }
    if (deleted > 0) toast.success(`${deleted} pelanggan dihapus`)
    if (deleted < ids.length) toast.error(`${ids.length - deleted} pelanggan dilewati (sudah diterima/dibayar atau punya dokumen aktif)`)
  }

  /**
   * #194/#226: an issued (non-draft) invoice recognises Piutang / Penjualan; later edits of the
   * amount post a correction journal for the difference.
   */
  function journalIssuedInvoice(invoice: ArInvoice | undefined) {
    if (!invoice) return
    const gl = syncArInvoiceToGl(invoice)
    if (!gl.ok) toast.error(`Faktur disimpan, tetapi jurnal GL gagal: ${gl.error}`)
  }

  function onSaveInvoice(event: FormEvent) {
    event.preventDefault()
    if (!invoiceForm.number.trim()) {
      toast.error("Nomor faktur wajib diisi")
      return
    }
    if (!invoiceForm.customerId) {
      toast.error("Pilih pelanggan")
      return
    }
    const amount = parseNominalInput(invoiceForm.amount)
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Masukkan nominal yang valid")
      return
    }

    if (editingInvoiceId) {
      const result = updateArInvoice(store, editingInvoiceId, {
        number: invoiceForm.number,
        customerId: invoiceForm.customerId,
        status: invoiceForm.status,
        amount,
        currency: invoiceForm.currency,
        issueDate: invoiceForm.issueDate,
        dueDate: invoiceForm.dueDate,
        memo: invoiceForm.memo,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      journalIssuedInvoice(result.invoices.find((item) => item.id === editingInvoiceId))
      toast.success("Faktur diperbarui")
    } else {
      if (isInvoiceNumberTaken(store, invoiceForm.number)) {
        toast.error(`Nomor faktur ${invoiceForm.number.trim()} sudah dipakai`)
        return
      }
      const invoice = createArInvoice({
        number: invoiceForm.number,
        customerId: invoiceForm.customerId,
        status: invoiceForm.status,
        amount,
        currency: invoiceForm.currency,
        issueDate: invoiceForm.issueDate,
        dueDate: invoiceForm.dueDate,
        memo: invoiceForm.memo,
      })
      commitStore({
        ...store,
        invoices: [invoice, ...store.invoices],
      })
      journalIssuedInvoice(invoice)
      setSelectedCustomerId(invoice.customerId)
      toast.success("Faktur dibuat")
    }

    setInvoiceSheetOpen(false)
    resetInvoiceForm()
  }

  function onDeleteInvoice(id: string) {
    const result = deleteArInvoice(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Faktur dihapus")
  }

  function onBulkDeleteInvoices(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteArInvoice(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    commitStore(next)
    if (deleted > 0) toast.success(`${deleted} faktur dihapus`)
    if (deleted < ids.length) toast.error(`${ids.length - deleted} faktur dilewati (sudah diterima/dibayar atau punya dokumen aktif)`)
  }

  function onMarkSent(invoice: ArInvoice) {
    if (invoice.status !== "draft") return
    const result = updateArInvoice(store, invoice.id, { status: "sent" })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    journalIssuedInvoice(result.invoices.find((item) => item.id === invoice.id))
    toast.success("Faktur ditandai terkirim")
  }

  function onConfirmPayment(event: FormEvent) {
    event.preventDefault()
    const amount = parseNominalInput(paymentForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Masukkan nominal yang valid")
      return
    }
    const result = recordArPayment(store, {
      invoiceId: paymentForm.invoiceId,
      amount,
      date: paymentForm.date,
      memo: paymentForm.memo,
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    // #194: Dr Kas/Bank, Cr Piutang Usaha (idempotent per payment id).
    const payment = result.payments[0]
    const invoice = result.invoices.find((item) => item.id === paymentForm.invoiceId)
    if (payment && invoice) {
      const gl = postArReceiptToGl({
        paymentId: payment.id,
        invoiceNumber: invoice.number,
        amount: payment.amount,
        receivedInKind: paymentForm.method,
        date: payment.date,
      })
      if (!gl.ok) toast.error(`Pembayaran dicatat, tetapi jurnal GL gagal: ${gl.error}`)
      // #226: the same receipt in Kas & Bank.
      const cb = postCashBankMovement({
        kind: paymentForm.method,
        direction: "in",
        amount: payment.amount,
        ref: `AR-RCPT ${payment.id}`,
        memo: `Penerimaan piutang · ${invoice.number}`,
        date: payment.date,
      })
      if (!cb.ok) toast.message(cb.error)
    }
    setPaymentOpen(false)
    toast.success("Pembayaran dicatat")
  }

  const rowActions2 = useLatestHandlers({ openCreateInvoice, onDeleteCustomer })
  const customerColumns = useMemo(
    () =>
      customerColumnHelper.columns([
        ...resourceBaseColumns<ArCustomerRow>(),
        customerColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pelanggan" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="flex min-w-0 flex-col gap-0.5 text-left"
              onClick={() =>
                selectCustomer(row.original.id, { switchToInvoices: true })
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
        customerColumnHelper.accessor("outstanding", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Belum dibayar" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatArMoney(row.original.outstanding, currencySettings.code)}
            </span>
          ),
        }),
        customerColumnHelper.accessor("overdue", {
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
              {formatArMoney(row.original.overdue, currencySettings.code)}
            </span>
          ),
        }),
        customerColumnHelper.accessor("openInvoices", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Terbuka" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.openInvoices}
            </span>
          ),
        }),
        customerColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <CustomerStatusBadge status={row.original.status} />
          ),
        }),
        customerColumnHelper.display({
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
                    selectCustomer(row.original.id, { switchToInvoices: true })
                  }
                >
                  Lihat faktur
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions2.openCreateInvoice(row.original.id)}
                >
                  Faktur baru
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openEditCustomer(row.original)}>
                  Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions2.onDeleteCustomer(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [currencySettings.code, store.customers, store.invoices, rowActions2],
  )

  const rowActions = useLatestHandlers({ onMarkSent, openPayment, onDeleteInvoice })
  const invoiceColumns = useMemo(
    () =>
      invoiceColumnHelper.columns([
        ...resourceBaseColumns<ArInvoice>(),
        invoiceColumnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Faktur" />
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
        invoiceColumnHelper.accessor("customerId", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pelanggan" />
          ),
          cell: ({ row }) => {
            const customer = customerById.get(row.original.customerId)
            return (
              <button
                type="button"
                className="text-left font-medium hover:underline"
                onClick={() => selectCustomer(row.original.customerId)}
              >
                {customer?.name ?? "Tidak diketahui"}
              </button>
            )
          },
        }),
        invoiceColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <InvoiceStatusBadge status={deriveInvoiceStatus(row.original)} />
          ),
        }),
        invoiceColumnHelper.accessor("amount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jumlah" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatArMoney(row.original.amount, row.original.currency)}
            </span>
          ),
        }),
        invoiceColumnHelper.display({
          id: "outstanding",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Saldo" />
          ),
          cell: ({ row }) => {
            const outstanding = invoiceOutstanding(row.original)
            return (
              <span
                className={cn(
                  "tabular-nums font-medium",
                  outstanding > 0 &&
                    deriveInvoiceStatus(row.original) === "overdue" &&
                    "text-destructive",
                )}
              >
                {formatArMoney(outstanding, row.original.currency)}
              </span>
            )
          },
        }),
        invoiceColumnHelper.accessor("dueDate", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jatuh tempo" />
          ),
          cell: ({ row }) => {
            const days = daysPastDue(row.original.dueDate)
            const outstanding = invoiceOutstanding(row.original)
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
                        : days >= -AR_DUE_SOON_DAYS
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
        invoiceColumnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const outstanding = invoiceOutstanding(row.original)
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
                    onClick={() => openEditInvoice(row.original)}
                  >
                    Edit
                  </DropdownMenuItem>
                  {row.original.status === "draft" ? (
                    <DropdownMenuItem
                      onClick={() => rowActions.onMarkSent(row.original)}
                    >
                      Tandai terkirim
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
                    onClick={() => rowActions.onDeleteInvoice(row.original.id)}
                  >
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [customerById, store.invoices, rowActions],
  )

  const selectedCustomerRow = filteredCustomers.find(
    (customer) => customer.id === selectedCustomerId,
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Piutang Usaha
              </h2>
              <p className="text-sm text-muted-foreground">
                Saldo pelanggan, faktur, dan penagihan.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openPayment()}
                disabled={payableInvoices.length === 0}
              >
                <BanknoteIcon />
                Catat pembayaran
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openCreateCustomer()}
              >
                <UsersIcon />
                Tambah pelanggan
              </Button>
              <Button size="sm" onClick={() => openCreateInvoice()}>
                <PlusIcon />
                Faktur baru
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total piutang
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(receivable.totalReceivable, {
                    code: receivable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {receivable.openInvoiceCount} terbuka · {receivable.currency}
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
                  {formatMoney(receivable.overdue, {
                    code: receivable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge
                  variant="outline"
                  className="border-destructive/30 text-destructive"
                >
                  {receivable.overdueInvoiceCount} faktur
                  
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
                  {formatMoney(receivable.dueSoon, {
                    code: receivable.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  Dalam {AR_DUE_SOON_DAYS} hari · {receivable.currency}
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-4">
            {AR_AGING_BUCKETS.map((bucket) => (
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

          {selectedCustomer ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
              <span className="text-sm text-muted-foreground">Dipilih:</span>
              <span className="text-sm font-medium">
                {selectedCustomer.name}
              </span>
              {selectedCustomerRow ? (
                <span className="text-sm tabular-nums text-muted-foreground">
                  {formatArMoney(
                    selectedCustomerRow.outstanding,
                    currencySettings.code,
                  )}{" "}
                  belum dibayar
                </span>
              ) : null}
              <div className="ml-auto flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openCreateInvoice(selectedCustomer.id)}
                >
                  <ReceiptIcon />
                  Faktur baru
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openEditCustomer(selectedCustomer)}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => selectCustomer(null)}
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
              <TabsTrigger value="customers">
                Pelanggan
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredCustomers.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="invoices">
                Faktur
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredInvoices.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="customers" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Pelanggan
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Piutang berjalan dan yang lewat jatuh tempo dalam mata uang toko ({currencySettings.code}).
                  </p>
                </div>
                <ResourceDataTable
                  data={customerPageRows}
                  columns={customerColumns}
                  searchValue={customerQuery}
                  onSearchChange={setCustomerQuery}
                  searchPlaceholder="Cari nama, perusahaan, email…"
                  batchEntityName="pelanggan"
                  onBatchDelete={onBulkDeleteCustomers}
                  addLabel="Tambah pelanggan"
                  onAddClick={openCreateCustomer}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredCustomers.length}
                  pagination={customerPagination}
                  onPaginationChange={setCustomerPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={AR_CUSTOMER_STATUSES}
                        value={customerStatusFilters}
                        onValueChange={setCustomerStatusFilters}
                        facets={customerStatusFacets}
                      />
                      {customersFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setCustomerQuery("")
                            setCustomerStatusFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="invoices" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">
                      Faktur
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {selectedCustomer
                        ? `Faktur untuk ${selectedCustomer.name}.`
                        : "Semua faktur pelanggan dan status pembayarannya."}
                    </p>
                  </div>
                  {selectedCustomerId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => selectCustomer(null)}
                    >
                      Tampilkan semua pelanggan
                    </Button>
                  ) : null}
                </div>
                <ResourceDataTable
                  data={invoicePageRows}
                  columns={invoiceColumns}
                  searchValue={invoiceQuery}
                  onSearchChange={setInvoiceQuery}
                  searchPlaceholder="Cari faktur, pelanggan, memo…"
                  batchEntityName="faktur"
                  onBatchDelete={onBulkDeleteInvoices}
                  addLabel="Faktur baru"
                  onAddClick={() => openCreateInvoice()}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredInvoices.length}
                  pagination={invoicePagination}
                  onPaginationChange={setInvoicePagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={AR_INVOICE_STATUSES}
                        value={invoiceStatusFilters}
                        onValueChange={setInvoiceStatusFilters}
                        facets={invoiceStatusFacets}
                      />
                      {invoicesFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setInvoiceQuery("")
                            setInvoiceStatusFilters([])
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
        open={customerSheetOpen}
        onOpenChange={onCustomerSheetOpenChange}
        title={editingCustomerId ? "Ubah pelanggan" : "Pelanggan baru"}
        description="Pelanggan piutang tersinkron ke Manajemen Pelanggan (termasuk Member POS). Saldo dari faktur belum lunas."
        footer={
          <CreateSheetSubmit form="ar-customer-form">
            <PlusIcon />
            {editingCustomerId ? "Simpan perubahan" : "Tambah pelanggan"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="ar-customer-form"
          className="grid gap-4"
          onSubmit={onSaveCustomer}
        >
          <div className="grid gap-2">
            <Label htmlFor="ar-customer-name">Nama</Label>
            <Input
              id="ar-customer-name"
              value={customerForm.name}
              onChange={(e) =>
                setCustomerForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="mis. Siti Rahma"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ar-customer-company">Perusahaan</Label>
            <Input
              id="ar-customer-company"
              value={customerForm.company}
              onChange={(e) =>
                setCustomerForm((prev) => ({
                  ...prev,
                  company: e.target.value,
                }))
              }
              placeholder="e.g. Harbor Supplies Co."
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ar-customer-email">Email</Label>
            <Input
              id="ar-customer-email"
              type="email"
              value={customerForm.email}
              onChange={(e) =>
                setCustomerForm((prev) => ({ ...prev, email: e.target.value }))
              }
              placeholder="billing@example.com"
            />
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={customerForm.status}
              onValueChange={(value) =>
                setCustomerForm((prev) => ({
                  ...prev,
                  status: value as ArCustomerStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {AR_CUSTOMER_STATUSES.map((status) => (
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
        open={invoiceSheetOpen}
        onOpenChange={onInvoiceSheetOpenChange}
        title={editingInvoiceId ? "Ubah faktur" : "Faktur baru"}
        description={
          editingInvoiceId
            ? "Perbarui detail faktur. Pembayaran dicatat terpisah."
            : "Buat faktur pelanggan di buku piutang."
        }
        footer={
          <CreateSheetSubmit form="ar-invoice-form">
            <PlusIcon />
            {editingInvoiceId ? "Simpan perubahan" : "Buat faktur"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="ar-invoice-form"
          className="grid gap-4"
          onSubmit={onSaveInvoice}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="ar-inv-number">Nomor</Label>
              <Input
                id="ar-inv-number"
                value={invoiceForm.number}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({
                    ...prev,
                    number: e.target.value,
                  }))
                }
                placeholder="INV-1009"
              />
            </div>
            <div className="grid gap-2">
              <Label>Status</Label>
              <Select
                value={invoiceForm.status}
                onValueChange={(value) =>
                  setInvoiceForm((prev) => ({
                    ...prev,
                    status: value as Exclude<ArInvoiceStatus, "overdue">,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {AR_INVOICE_STATUSES.filter(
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
            <Label>Pelanggan</Label>
            <CustomerCombobox
              value={{
                customerId:
                  loadCustomerStore().customers.find(
                    (c) =>
                      c.name.trim().toLowerCase() ===
                      (customerById.get(invoiceForm.customerId)?.name ?? "")
                        .trim()
                        .toLowerCase(),
                  )?.id ?? "",
                name: customerById.get(invoiceForm.customerId)?.name ?? "",
              }}
              onValueChange={(next) => {
                const master = loadCustomerStore().customers.find(
                  (c) =>
                    c.id === next.customerId ||
                    c.name.trim().toLowerCase() === next.name.trim().toLowerCase(),
                )
                if (!master) return
                const linked = ensureArCustomerFromMaster(master, store)
                setStore(linked.store)
                setInvoiceForm((prev) => ({
                  ...prev,
                  customerId: linked.customer.id,
                }))
              }}
              placeholder="Pilih atau buat pelanggan (Manajemen Pelanggan)"
              allowCreate
            />
            <p className="text-muted-foreground text-xs">
              Terhubung ke Manajemen Pelanggan. Member POS juga tersinkron ke master pelanggan.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="ar-inv-amount">Jumlah</Label>
              <AmountInput
                id="ar-inv-amount"
                value={invoiceForm.amount}
                onValueChange={(amount) =>
                  setInvoiceForm((prev) => ({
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
                value={invoiceForm.currency}
                onValueChange={(value) =>
                  setInvoiceForm((prev) => ({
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
              <Label htmlFor="ar-inv-issue">Tanggal terbit</Label>
              <Input
                id="ar-inv-issue"
                type="date"
                value={invoiceForm.issueDate}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({
                    ...prev,
                    issueDate: e.target.value,
                  }))
                }
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="ar-inv-due">Jatuh tempo</Label>
              <Input
                id="ar-inv-due"
                type="date"
                value={invoiceForm.dueDate}
                onChange={(e) =>
                  setInvoiceForm((prev) => ({
                    ...prev,
                    dueDate: e.target.value,
                  }))
                }
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ar-inv-memo">Memo</Label>
            <Textarea
              id="ar-inv-memo"
              value={invoiceForm.memo}
              onChange={(e) =>
                setInvoiceForm((prev) => ({ ...prev, memo: e.target.value }))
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
              Catat penerimaan atas faktur terbuka. Mengurangi saldo piutang.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onConfirmPayment}>
            <div className="grid gap-2">
              <Label>Faktur</Label>
              <Select
                value={paymentForm.invoiceId}
                onValueChange={(value) => {
                  const invoice = store.invoices.find(
                    (item) => item.id === value,
                  )
                  setPaymentForm((prev) => ({
                    ...prev,
                    invoiceId: value,
                    amount: invoice
                      ? formatNominalDisplay(invoiceOutstanding(invoice))
                      : prev.amount,
                  }))
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih faktur" />
                </SelectTrigger>
                <SelectContent>
                  {payableInvoices.map((invoice) => {
                    const customer = customerById.get(invoice.customerId)
                    return (
                      <SelectItem key={invoice.id} value={invoice.id}>
                        {invoice.number} · {customer?.name ?? "Tidak diketahui"} (
                        {formatArMoney(
                          invoiceOutstanding(invoice),
                          invoice.currency,
                        )}
                        )
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
            {paymentInvoice ? (
              <p className="text-sm text-muted-foreground">
                Belum dibayar{" "}
                <span className="font-medium text-foreground">
                  {formatArMoney(
                    invoiceOutstanding(paymentInvoice),
                    paymentInvoice.currency,
                  )}
                </span>
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="ar-pay-amount">Jumlah</Label>
                <AmountInput
                  id="ar-pay-amount"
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
                <Label htmlFor="ar-pay-date">Tanggal</Label>
                <Input
                  id="ar-pay-date"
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
              <Label>Diterima di</Label>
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
              <Label htmlFor="ar-pay-memo">Memo</Label>
              <Textarea
                id="ar-pay-memo"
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
