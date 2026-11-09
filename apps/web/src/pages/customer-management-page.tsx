"use client"

import { paymentTermsLabel } from "@/lib/vendor-store"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BanIcon,
  Building2Icon,
  CheckCircle2Icon,
  ClockIcon,
  EllipsisVerticalIcon,
  PlusIcon,
  ShoppingCartIcon,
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
import { pageSlice } from "@/lib/table-page"
import { yieldToUi } from "@/lib/heavy-work"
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
import { AR_STORAGE_KEY } from "@/lib/ar-store"
import { useTx } from "@/lib/i18n"
import { loadCurrencySettings, type CurrencyCode } from "@/lib/currency-settings"
import {
  createCustomer,
  CUSTOMER_PAYMENT_TERMS,
  CUSTOMER_STATUSES,
  CUSTOMER_STORAGE_KEY,
  CUSTOMER_TYPES,
  customerStatusLabel,
  customerTypeLabel,
  deleteCustomer,
  loadCustomerStore,
  nextCustomerCode,
  persistCustomerStore,
  setCustomerStatus,
  sortCustomersByName,
  summarizeCustomers,
  updateCustomer,
  type Customer,
  type CustomerStatus,
  type CustomerStore,
  type CustomerType,
} from "@/lib/customer-store"
import {
  DO_STORAGE_KEY,
  doStatusLabel,
  loadDoStore,
  type DeliveryOrder,
} from "@/lib/delivery-order-store"
import {
  LEAD_STORAGE_KEY,
  leadStageLabel,
  loadLeadStore,
  type Lead,
} from "@/lib/lead-store"
import {
  effectiveQuotationStatus,
  formatQuotationMoney,
  loadQuotationStore,
  QUOTATION_STORAGE_KEY,
  quotationStatusLabel,
  type SalesQuotation,
} from "@/lib/quotation-store"
import {
  loadSalesOrderStore,
  SALES_ORDER_STORAGE_KEY,
  salesOrderStatusLabel,
  salesOrderTotal,
  type SalesOrder,
} from "@/lib/sales-order-store"

const NONE_LEAD = "__none__"

const columnHelper = createResourceColumnHelper<Customer>()

type RecentDoc = {
  kind: "Quotation" | "Order" | "Delivery"
  number: string
  date: string
  statusLabel: string
}

type CustomerActivity = {
  quotationsCount: number
  openQuotationsCount: number
  ordersCount: number
  openOrdersCount: number
  deliveriesCount: number
  totalOrderValue: number
  valueCurrency: CurrencyCode | null
  lastOrderDate: string | null
  recentDocs: RecentDoc[]
}

type PerformanceRow = Customer & {
  quotationsCount: number
  ordersCount: number
  deliveriesCount: number
  totalOrderValue: number
  valueCurrency: CurrencyCode | null
  lastOrderDate: string | null
  receivable: number | null
  receivableCurrency: CurrencyCode | null
}

const performanceColumnHelper = createResourceColumnHelper<PerformanceRow>()

const EMPTY_ACTIVITY: CustomerActivity = {
  quotationsCount: 0,
  openQuotationsCount: 0,
  ordersCount: 0,
  openOrdersCount: 0,
  deliveriesCount: 0,
  totalOrderValue: 0,
  valueCurrency: null,
  lastOrderDate: null,
  recentDocs: [],
}

type ArHint = { outstanding: number; openInvoices: number; currency: CurrencyCode }

type CustomerFormState = {
  code: string
  name: string
  type: CustomerType
  contactPerson: string
  email: string
  phone: string
  city: string
  address: string
  taxId: string
  paymentTerms: string
  creditLimit: string
  status: CustomerStatus
  tags: string
  notes: string
  leadId: string
}

function emptyCustomerForm(code = ""): CustomerFormState {
  return {
    code,
    name: "",
    type: "retail",
    contactPerson: "",
    email: "",
    phone: "",
    city: "",
    address: "",
    taxId: "",
    paymentTerms: "NET 30",
    creditLimit: "",
    status: "active",
    tags: "",
    notes: "",
    leadId: NONE_LEAD,
  }
}

/** Normalized company matching across Sales docs (trim, case, whitespace). */
function normalizeCompanyName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ")
}

function truncateLabel(text: string, max = 36): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function isOpenQuotation(q: SalesQuotation): boolean {
  const eff = effectiveQuotationStatus(q)
  return eff === "draft" || eff === "sent"
}

function isOpenOrder(order: SalesOrder): boolean {
  return (
    order.status === "draft" ||
    order.status === "confirmed" ||
    order.status === "partially_delivered"
  )
}

function buildActivityMap(
  quotations: SalesQuotation[],
  orders: SalesOrder[],
  deliveries: DeliveryOrder[],
): Map<string, CustomerActivity> {
  const map = new Map<string, CustomerActivity>()
  const ensure = (name: string): CustomerActivity | null => {
    const key = normalizeCompanyName(name)
    if (!key) return null
    const existing = map.get(key)
    if (existing) return existing
    const next: CustomerActivity = {
      quotationsCount: 0,
      openQuotationsCount: 0,
      ordersCount: 0,
      openOrdersCount: 0,
      deliveriesCount: 0,
      totalOrderValue: 0,
      valueCurrency: null,
      lastOrderDate: null,
      recentDocs: [],
    }
    map.set(key, next)
    return next
  }
  for (const q of quotations) {
    const activity = ensure(q.company || q.customerName)
    if (!activity) continue
    activity.quotationsCount += 1
    if (isOpenQuotation(q)) activity.openQuotationsCount += 1
    activity.recentDocs.push({
      kind: "Quotation",
      number: q.number,
      date: q.date,
      statusLabel: quotationStatusLabel(effectiveQuotationStatus(q)),
    })
  }
  for (const order of orders) {
    const activity = ensure(order.company || order.customerName)
    if (!activity) continue
    activity.ordersCount += 1
    if (isOpenOrder(order)) activity.openOrdersCount += 1
    if (order.status !== "cancelled") {
      activity.totalOrderValue += salesOrderTotal(order)
      activity.valueCurrency ??= order.currency
    }
    if (!activity.lastOrderDate || order.date > activity.lastOrderDate) {
      activity.lastOrderDate = order.date
    }
    activity.recentDocs.push({
      kind: "Order",
      number: order.number,
      date: order.date,
      statusLabel: salesOrderStatusLabel(order.status),
    })
  }
  for (const delivery of deliveries) {
    const activity = ensure(delivery.company || delivery.customerName)
    if (!activity) continue
    if (delivery.status !== "cancelled") activity.deliveriesCount += 1
    activity.recentDocs.push({
      kind: "Delivery",
      number: delivery.number,
      date: delivery.date,
      statusLabel: doStatusLabel(delivery.status),
    })
  }
  for (const activity of map.values()) {
    activity.recentDocs.sort((a, b) => b.date.localeCompare(a.date))
    activity.recentDocs = activity.recentDocs.slice(0, 5)
  }
  return map
}

/**
 * Read-only AR hint, matched by normalized company/name.
 * Parses the raw AR key directly so opening this page never seeds or
 * mutates the separate Finance AR store (`starter.finance.ar`).
 */
function loadArHints(): Map<string, ArHint> {
  const map = new Map<string, ArHint>()
  try {
    const raw = localStorage.getItem(AR_STORAGE_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw) as {
      customers?: Array<{ id?: string; name?: string; company?: string }>
      invoices?: Array<{
        customerId?: string
        status?: string
        amount?: number
        amountPaid?: number
        currency?: string
      }>
    }
    const customers = Array.isArray(parsed.customers) ? parsed.customers : []
    const invoices = Array.isArray(parsed.invoices) ? parsed.invoices : []
    const byCustomerId = new Map<string, ArHint>()
    for (const invoice of invoices) {
      if (!invoice.customerId || invoice.status === "draft") continue
      const outstanding = Math.max(0, (Number(invoice.amount) || 0) - (Number(invoice.amountPaid) || 0))
      if (outstanding <= 0) continue
      const hint = byCustomerId.get(invoice.customerId) ?? {
        outstanding: 0,
        openInvoices: 0,
        currency: (invoice.currency as CurrencyCode) || "USD",
      }
      hint.outstanding += outstanding
      hint.openInvoices += 1
      byCustomerId.set(invoice.customerId, hint)
    }
    for (const customer of customers) {
      if (!customer.id) continue
      const hint = byCustomerId.get(customer.id)
      if (!hint) continue
      for (const key of [customer.company, customer.name]) {
        const normalized = key ? normalizeCompanyName(key) : ""
        if (normalized) map.set(normalized, hint)
      }
    }
  } catch {
    return map
  }
  return map
}

function StatusBadge({ status }: { status: CustomerStatus }) {
  if (status === "active") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {customerStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "blocked") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <BanIcon className="size-3.5" />
        {customerStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
    >
      <ClockIcon className="size-3.5" />
      {customerStatusLabel(status)}
    </Badge>
  )
}

export function CustomerManagementPage() {
  const tx = useTx()
  const [store, setStore] = useState<CustomerStore>({ customers: [] })
  const [quotations, setQuotations] = useState<SalesQuotation[]>([])
  const [orders, setOrders] = useState<SalesOrder[]>([])
  const [deliveries, setDeliveries] = useState<DeliveryOrder[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  const [arHints, setArHints] = useState<Map<string, ArHint>>(new Map())
  const [workspaceCurrency] = useState<CurrencyCode>(() => loadCurrencySettings().code)
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [typeFilters, setTypeFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [activeTab, setActiveTab] = useState("customers")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<CustomerFormState>(() => emptyCustomerForm())

  function refreshRelated() {
    try {
      setQuotations(loadQuotationStore().quotations)
    } catch {
      setQuotations([])
    }
    try {
      setOrders(loadSalesOrderStore().orders)
    } catch {
      setOrders([])
    }
    try {
      setDeliveries(loadDoStore().orders)
    } catch {
      setDeliveries([])
    }
    try {
      setLeads(loadLeadStore().leads)
    } catch {
      setLeads([])
    }
    setArHints(loadArHints())
  }

  useEffect(() => {
    let cancelled = false
    void import("@/lib/party-bridges").then(
      async ({ syncCustomersFromMembers, syncCustomersWithAccountsReceivable }) => {
        syncCustomersFromMembers()
        syncCustomersWithAccountsReceivable()
        if (cancelled) return
        // Paint customer table first; wholesale QT/SO/DO/lead/AR parse after idle.
        setStore(loadCustomerStore())
        await yieldToUi()
        if (cancelled) return
        refreshRelated()
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const customerKeys = new Set([CUSTOMER_STORAGE_KEY])
    const relatedKeys = new Set([
      QUOTATION_STORAGE_KEY,
      SALES_ORDER_STORAGE_KEY,
      DO_STORAGE_KEY,
      LEAD_STORAGE_KEY,
      AR_STORAGE_KEY,
    ])
    let relatedTimer: number | null = null
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || customerKeys.has(event.key) || relatedKeys.has(event.key)) {
        if (event.key === null || customerKeys.has(event.key)) {
          setStore(loadCustomerStore())
        }
        if (event.key === null || relatedKeys.has(event.key)) {
          if (relatedTimer != null) window.clearTimeout(relatedTimer)
          relatedTimer = window.setTimeout(() => {
            relatedTimer = null
            void yieldToUi().then(() => refreshRelated())
          }, 0)
        }
      }
    }
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener("storage", onStorage)
      if (relatedTimer != null) window.clearTimeout(relatedTimer)
    }
  }, [])

  const activityByCustomer = useMemo(
    () => buildActivityMap(quotations, orders, deliveries),
    [quotations, orders, deliveries],
  )

  const activityFor = (customer: Customer): CustomerActivity =>
    activityByCustomer.get(normalizeCompanyName(customer.name)) ?? EMPTY_ACTIVITY

  const arHintFor = (customer: Customer): ArHint | null =>
    arHints.get(normalizeCompanyName(customer.name)) ?? null

  const hasArMatches = useMemo(
    () => store.customers.some((customer) => arHintFor(customer)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.customers, arHints],
  )

  const summary = useMemo(() => summarizeCustomers(store.customers), [store.customers])

  const hasOrderData = orders.length > 0
  const customersWithOpenOrders = useMemo(
    () =>
      store.customers.filter((customer) => {
        const activity = activityFor(customer)
        // Fallback before any Sales Order exists: sent quotations count as open demand.
        return hasOrderData ? activity.openOrdersCount > 0 : activity.openQuotationsCount > 0
      }).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.customers, activityByCustomer, hasOrderData],
  )

  const sorted = useMemo(() => sortCustomersByName(store.customers), [store.customers])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return sorted
    return sorted.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        customerTypeLabel(item.type).toLowerCase().includes(q) ||
        item.contactPerson.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.city.toLowerCase().includes(q) ||
        customerStatusLabel(item.status).toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.includes(q)) ||
        (item.notes?.toLowerCase().includes(q) ?? false),
    )
  }, [sorted, query])

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.status),
    [queryFiltered],
  )
  const typeFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (item) => item.type),
    [queryFiltered],
  )
  const typeOptions = useMemo(
    () => CUSTOMER_TYPES.map((item) => ({ label: item.label, value: item.value })),
    [],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter((item) => {
        if (statusFilters.length > 0 && !statusFilters.includes(item.status)) return false
        if (typeFilters.length > 0 && !typeFilters.includes(item.type)) return false
        return true
      }),
    [queryFiltered, statusFilters, typeFilters],
  )

  const isFiltered =
    query.trim().length > 0 || statusFilters.length > 0 || typeFilters.length > 0

  const pageRows = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )

  const performanceRows = useMemo<PerformanceRow[]>(
    () =>
      filtered.map((customer) => {
        const activity = activityFor(customer)
        const hint = arHintFor(customer)
        return {
          ...customer,
          quotationsCount: activity.quotationsCount,
          ordersCount: activity.ordersCount,
          deliveriesCount: activity.deliveriesCount,
          totalOrderValue: activity.totalOrderValue,
          valueCurrency: activity.valueCurrency,
          lastOrderDate: activity.lastOrderDate,
          receivable: hint?.outstanding ?? null,
          receivableCurrency: hint?.currency ?? null,
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, activityByCustomer, arHints],
  )

  const performancePageRows = useMemo(
    () => pageSlice(performanceRows, pagination),
    [performanceRows, pagination],
  )

  /** Won leads not yet customers (matched by company or stored source lead). */
  const convertibleLeads = useMemo(
    () =>
      leads.filter(
        (lead) =>
          lead.stage === "won" &&
          !store.customers.some(
            (customer) =>
              customer.sourceLeadId === lead.id ||
              (lead.company.trim() &&
                normalizeCompanyName(customer.name) === normalizeCompanyName(lead.company)),
          ),
      ),
    [leads, store.customers],
  )

  const selectedLead =
    form.leadId !== NONE_LEAD ? convertibleLeads.find((l) => l.id === form.leadId) ?? null : null

  const editingCustomer = editingId
    ? store.customers.find((item) => item.id === editingId) ?? null
    : null
  const editingActivity = editingCustomer ? activityFor(editingCustomer) : EMPTY_ACTIVITY
  const editingArHint = editingCustomer ? arHintFor(editingCustomer) : null

  function commitStore(next: CustomerStore) {
    setStore(next)
    persistCustomerStore(next)
  }

  function resetForm() {
    setForm(emptyCustomerForm(nextCustomerCode(store.customers)))
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreate() {
    setEditingId(null)
    refreshRelated()
    setForm(emptyCustomerForm(nextCustomerCode(store.customers)))
    setSheetOpen(true)
  }

  function openEdit(customer: Customer) {
    refreshRelated()
    setEditingId(customer.id)
    setForm({
      code: customer.code,
      name: customer.name,
      type: customer.type,
      contactPerson: customer.contactPerson,
      email: customer.email,
      phone: customer.phone,
      city: customer.city,
      address: customer.address,
      taxId: customer.taxId,
      paymentTerms: customer.paymentTerms,
      creditLimit: customer.creditLimit ? formatNominalDisplay(customer.creditLimit) : "",
      status: customer.status,
      tags: customer.tags.join(", "),
      notes: customer.notes ?? "",
      leadId: NONE_LEAD,
    })
    setSheetOpen(true)
  }

  function onLeadChange(leadId: string) {
    setForm((prev) => {
      if (leadId === NONE_LEAD) return { ...prev, leadId }
      const lead = convertibleLeads.find((l) => l.id === leadId)
      if (!lead) return { ...prev, leadId }
      // Prefill only — converting a lead never mutates the lead.
      return {
        ...prev,
        leadId,
        name: lead.company || prev.name,
        contactPerson: lead.contactPerson || prev.contactPerson,
        email: lead.email || prev.email,
        phone: lead.phone || prev.phone,
      }
    })
  }

  function onSave(event: FormEvent) {
    event.preventDefault()
    const input = {
      code: form.code,
      name: form.name,
      type: form.type,
      contactPerson: form.contactPerson,
      email: form.email,
      phone: form.phone,
      city: form.city,
      address: form.address,
      taxId: form.taxId,
      paymentTerms: form.paymentTerms,
      creditLimit: form.creditLimit.trim() === "" ? 0 : parseNominalInput(form.creditLimit) || 0,
      status: form.status,
      tags: form.tags,
      notes: form.notes,
      sourceLeadId:
        !editingId && selectedLead ? selectedLead.id : editingCustomer?.sourceLeadId,
    }
    if (editingId) {
      const result = updateCustomer(store, editingId, input)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      const updated = result.customers.find((c) => c.id === editingId)
      if (updated) {
        void import("@/lib/party-bridges").then(({ ensureArCustomerFromMaster }) => {
          ensureArCustomerFromMaster(updated)
        })
      }
      toast.success("Pelanggan diperbarui")
    } else {
      const created = createCustomer(store, input)
      if ("error" in created) {
        toast.error(created.error)
        return
      }
      commitStore({ customers: [created, ...store.customers] })
      void import("@/lib/party-bridges").then(({ ensureArCustomerFromMaster }) => {
        ensureArCustomerFromMaster(created)
      })
      toast.success("Pelanggan dibuat (tersinkron ke Piutang Usaha)")
    }
    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const result = deleteCustomer(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Pelanggan dihapus")
  }

  function onBulkDelete(ids: string[]) {
    let next = store
    let removed = 0
    for (const id of ids) {
      const result = deleteCustomer(next, id)
      if ("error" in result) continue
      next = result
      removed += 1
    }
    commitStore(next)
    if (removed === 0) {
      toast.error("Tidak ada pelanggan yang bisa dihapus")
      return
    }
    toast.success(`${removed} pelanggan dihapus`)
  }

  function onSetStatus(id: string, status: CustomerStatus): boolean {
    const result = setCustomerStatus(store, id, status)
    if ("error" in result) {
      toast.error(result.error)
      return false
    }
    commitStore(result)
    if (editingId === id) {
      setForm((prev) => ({ ...prev, status }))
    }
    toast.success(`Status pelanggan diubah menjadi ${customerStatusLabel(status).toLowerCase()}`)
    return true
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Customer>(),
        columnHelper.accessor("code", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Kode" />,
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">{row.original.code}</span>
          ),
        }),
        columnHelper.accessor("name", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pelanggan" />,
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
        columnHelper.accessor("type", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Tipe" />,
          cell: ({ row }) => (
            <span className="text-muted-foreground">{customerTypeLabel(row.original.type)}</span>
          ),
        }),
        columnHelper.display({
          id: "contact",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Kontak" />,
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
          header: ({ column }) => <ResourceColumnHeader column={column} title="Kota" />,
          cell: ({ row }) => (
            <span className="text-muted-foreground">{row.original.city || "—"}</span>
          ),
        }),
        columnHelper.accessor("paymentTerms", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Termin Pembayaran" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">{paymentTermsLabel(row.original.paymentTerms)}</span>
          ),
        }),
        columnHelper.accessor("creditLimit", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Batas Kredit" />
          ),
          cell: ({ row }) =>
            row.original.creditLimit > 0 ? (
              <span className="tabular-nums text-muted-foreground">
                {formatQuotationMoney(row.original.creditLimit, workspaceCurrency)}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        columnHelper.display({
          id: "tags",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Label" />,
          cell: ({ row }) => {
            const tags = row.original.tags
            if (tags.length === 0) return <span className="text-muted-foreground">—</span>
            return (
              <div className="flex max-w-40 flex-wrap gap-1">
                {tags.slice(0, 2).map((tag) => (
                  <Badge key={tag} variant="secondary" className="h-5 px-1.5 text-[10px]">
                    {tag}
                  </Badge>
                ))}
                {tags.length > 2 ? (
                  <span className="text-xs text-muted-foreground">+{tags.length - 2}</span>
                ) : null}
              </div>
            )
          },
        }),
        columnHelper.display({
          id: "openOrders",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pesanan terbuka" />,
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {activityFor(row.original).openOrdersCount}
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
                    <DropdownMenuItem onClick={() => onSetStatus(item.id, "active")}>
                      <CheckCircle2Icon className="size-3.5" />
                      Aktifkan
                    </DropdownMenuItem>
                  ) : null}
                  {item.status !== "inactive" ? (
                    <DropdownMenuItem onClick={() => onSetStatus(item.id, "inactive")}>
                      <ClockIcon className="size-3.5" />
                      Nonaktifkan
                    </DropdownMenuItem>
                  ) : null}
                  {item.status !== "blocked" ? (
                    <DropdownMenuItem onClick={() => onSetStatus(item.id, "blocked")}>
                      <BanIcon className="size-3.5" />
                      Blokir
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => onDelete(item.id)}>
                    Hapus
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.customers, activityByCustomer, workspaceCurrency],
  )

  const performanceColumns = useMemo(
    () =>
      performanceColumnHelper.columns([
        ...resourceBaseColumns<PerformanceRow>(),
        performanceColumnHelper.accessor("name", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pelanggan" />,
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
        performanceColumnHelper.accessor("type", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Tipe" />,
          cell: ({ row }) => (
            <span className="text-muted-foreground">{customerTypeLabel(row.original.type)}</span>
          ),
        }),
        performanceColumnHelper.accessor("status", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Status" />,
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        performanceColumnHelper.accessor("quotationsCount", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Penawaran" />,
          cell: ({ row }) => <span className="tabular-nums">{row.original.quotationsCount}</span>,
        }),
        performanceColumnHelper.accessor("ordersCount", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pesanan" />,
          cell: ({ row }) => <span className="tabular-nums">{row.original.ordersCount}</span>,
        }),
        performanceColumnHelper.accessor("deliveriesCount", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pengiriman" />,
          cell: ({ row }) => <span className="tabular-nums">{row.original.deliveriesCount}</span>,
        }),
        performanceColumnHelper.display({
          id: "totalOrderValue",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Total nilai pesanan" />,
          cell: ({ row }) =>
            row.original.valueCurrency ? (
              <span className="font-medium tabular-nums">
                {formatQuotationMoney(row.original.totalOrderValue, row.original.valueCurrency)}
              </span>
            ) : (
              <span className="text-muted-foreground">—</span>
            ),
        }),
        performanceColumnHelper.display({
          id: "lastOrderDate",
          header: ({ column }) => <ResourceColumnHeader column={column} title="Pesanan terakhir" />,
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.lastOrderDate ?? "—"}
            </span>
          ),
        }),
        ...(hasArMatches
          ? [
              performanceColumnHelper.display({
                id: "receivable",
                header: ({ column }) => (
                  <ResourceColumnHeader column={column} title="Piutang (AR)" />
                ),
                cell: ({ row }) =>
                  row.original.receivable !== null && row.original.receivableCurrency ? (
                    <span className="tabular-nums text-muted-foreground">
                      {formatQuotationMoney(row.original.receivable, row.original.receivableCurrency)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  ),
              }),
            ]
          : []),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.customers, hasArMatches],
  )

  const filterSlot = (
    <div className="flex flex-wrap items-center gap-2">
      <DataTableFacetedFilter
        title="Status"
        options={CUSTOMER_STATUSES}
        value={statusFilters}
        onValueChange={setStatusFilters}
        facets={statusFacets}
      />
      <DataTableFacetedFilter
        title="Tipe"
        options={typeOptions}
        value={typeFilters}
        onValueChange={setTypeFilters}
        facets={typeFacets}
      />
      {isFiltered ? (
        <DataTableToolbarReset
          onReset={() => {
            setQuery("")
            setStatusFilters([])
            setTypeFilters([])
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
              <h2 className="text-lg font-semibold tracking-tight">{tx("Customer Management", "Manajemen Pelanggan")}</h2>
              <p className="text-sm text-muted-foreground">
                {tx("Customer master, contacts, credit terms, and sales activity — offline in localStorage.", "Data induk pelanggan, kontak, termin kredit, dan aktivitas penjualan — offline di penyimpanan lokal.")}
              </p>
            </div>
            <Button size="sm" onClick={openCreate}>
              <PlusIcon />
              Pelanggan baru
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @3xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Building2Icon className="size-3.5" />
                  Total pelanggan
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{summary.totalCount}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">di master pelanggan</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <CheckCircle2Icon className="size-3.5" />
                  Pelanggan aktif
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{summary.activeCount}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">tersedia untuk pesanan baru</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <BanIcon className="size-3.5" />
                  Diblokir / Nonaktif
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {summary.blockedCount + summary.inactiveCount}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {summary.blockedCount} diblokir · {summary.inactiveCount} nonaktif
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ShoppingCartIcon className="size-3.5" />
                  Pelanggan dengan pesanan terbuka
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">{customersWithOpenOrders}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {hasOrderData ? "pesanan draf, dikonfirmasi, atau sebagian" : "penawaran terbuka (belum ada pesanan)"}
                </p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="customers">
                Pelanggan
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {filtered.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="activity">
                Aktivitas
                <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
                  {performanceRows.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="customers" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">Pelanggan</h3>
                  <p className="text-sm text-muted-foreground">
                    Buka pelanggan untuk melihat kontak, termin kredit, dan aktivitas penawaran / pesanan terkait.
                  </p>
                </div>
                <ResourceDataTable
                  data={pageRows}
                  columns={columns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari kode, pelanggan, kontak, kota, tag…"
                  batchEntityName="pelanggan"
                  onBatchDelete={onBulkDelete}
                  addLabel="Pelanggan baru"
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

            <TabsContent value="activity" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">Aktivitas pelanggan</h3>
                  <p className="text-sm text-muted-foreground">
                    Penawaran, pesanan, dan surat jalan diambil (hanya-baca) berdasarkan nama perusahaan dari Penawaran Penjualan, Pesanan Penjualan, dan Surat Jalan.
                  </p>
                </div>
                <ResourceDataTable
                  data={performancePageRows}
                  columns={performanceColumns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari kode, pelanggan, kontak, kota, tag…"
                  batchEntityName="pelanggan"
                  onBatchDelete={onBulkDelete}
                  addLabel="Pelanggan baru"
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
        title={editingId ? "Ubah pelanggan" : "Pelanggan baru"}
        description="Data induk untuk penawaran, pesanan, dan termin kredit."
        footer={
          <CreateSheetSubmit form="customer-form">
            <PlusIcon />
            {editingId ? "Simpan perubahan" : "Buat pelanggan"}
          </CreateSheetSubmit>
        }
      >
        <form id="customer-form" className="grid min-w-0 gap-4" onSubmit={onSave}>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-code">Kode</Label>
              <Input
                id="customer-code"
                value={form.code}
                onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value }))}
                placeholder={nextCustomerCode(store.customers)}
              />
              <p className="truncate text-xs text-muted-foreground">
                Biarkan sesuai saran atau isi kode unik sendiri.
              </p>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label>Status</Label>
              <Select
                value={form.status}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, status: value as CustomerStatus }))
                }
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_STATUSES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {!editingId ? (
            <div className="grid min-w-0 gap-2">
              <Label>Dari Prospek (opsional)</Label>
              <Select value={form.leadId} onValueChange={onLeadChange}>
                <SelectTrigger
                  className="w-full min-w-0"
                  title={selectedLead ? selectedLead.company : undefined}
                >
                  <SelectValue placeholder="Prospek menang yang belum jadi pelanggan" />
                </SelectTrigger>
                <SelectContent className="max-w-[min(24rem,calc(100vw-2rem))]">
                  <SelectItem value={NONE_LEAD}>Tidak ada</SelectItem>
                  {convertibleLeads.map((lead) => (
                    <SelectItem
                      key={lead.id}
                      value={lead.id}
                      title={lead.company || lead.name}
                    >
                      {truncateLabel(lead.company || lead.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedLead ? (
                <p
                  className="truncate text-xs text-muted-foreground"
                  title={`${selectedLead.company} · ${leadStageLabel(selectedLead.stage)}`}
                >
                  {leadStageLabel(selectedLead.stage)} · {truncateLabel(selectedLead.company || selectedLead.name)} — hanya mengisi perusahaan &amp; kontak.
                </p>
              ) : (
                <p className="truncate text-xs text-muted-foreground">
                  Prospek menang yang belum jadi pelanggan — memilih hanya mengisi otomatis.
                </p>
              )}
            </div>
          ) : null}

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="customer-name">Nama perusahaan</Label>
            <Input
              id="customer-name"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Nama perusahaan atau pelanggan"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-2">
              <Label>Tipe</Label>
              <Select
                value={form.type}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, type: value as CustomerType }))
                }
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="Tipe" />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_TYPES.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label>Termin Pembayaran</Label>
              <Select
                value={form.paymentTerms}
                onValueChange={(value) => setForm((prev) => ({ ...prev, paymentTerms: value }))}
              >
                <SelectTrigger className="w-full min-w-0">
                  <SelectValue placeholder="Termin pembayaran" />
                </SelectTrigger>
                <SelectContent>
                  {CUSTOMER_PAYMENT_TERMS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-contact">Narahubung</Label>
              <Input
                id="customer-contact"
                value={form.contactPerson}
                onChange={(e) => setForm((prev) => ({ ...prev, contactPerson: e.target.value }))}
                placeholder="Kontak utama"
              />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-phone">Telepon</Label>
              <Input
                id="customer-phone"
                value={form.phone}
                onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                placeholder="+62 …"
              />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="customer-email">Email</Label>
            <Input
              id="customer-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
              placeholder="kontak@perusahaan.co.id"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-city">Kota</Label>
              <Input
                id="customer-city"
                value={form.city}
                onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                placeholder="Kota"
              />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-credit">Batas Kredit</Label>
              <AmountInput
                id="customer-credit"
                value={form.creditLimit}
                onValueChange={(creditLimit) => setForm((prev) => ({ ...prev, creditLimit }))}
                placeholder="0"
              />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="customer-address">Alamat</Label>
            <Textarea
              id="customer-address"
              value={form.address}
              onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
              placeholder="Alamat jalan"
              rows={2}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-tax">NPWP</Label>
              <Input
                id="customer-tax"
                value={form.taxId}
                onChange={(e) => setForm((prev) => ({ ...prev, taxId: e.target.value }))}
                placeholder="00.000.000.0-000.000"
              />
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="customer-tags">Label</Label>
              <Input
                id="customer-tags"
                value={form.tags}
                onChange={(e) => setForm((prev) => ({ ...prev, tags: e.target.value }))}
                placeholder="cafe, pos"
              />
            </div>
          </div>

          <div className="grid min-w-0 gap-2">
            <Label htmlFor="customer-notes">Catatan</Label>
            <Textarea
              id="customer-notes"
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Catatan internal (opsional)"
              rows={2}
            />
          </div>

          {editingId && editingCustomer ? (
            <div className="grid min-w-0 gap-3 rounded-lg border p-3">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <TruckIcon className="size-4 text-muted-foreground" />
                Aktivitas Terkait
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.openQuotationsCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Penawaran terbuka</p>
                </div>
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.ordersCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Total pesanan</p>
                </div>
                <div className="rounded-md bg-muted/50 px-2 py-2">
                  <p className="text-lg font-semibold tabular-nums">
                    {editingActivity.openOrdersCount}
                  </p>
                  <p className="text-xs text-muted-foreground">Pesanan terbuka</p>
                </div>
              </div>
              {editingArHint ? (
                <p className="truncate text-xs text-muted-foreground">
                  Piutang (AR, hanya-baca):{" "}
                  {formatQuotationMoney(editingArHint.outstanding, editingArHint.currency)} ·{" "}
                  {editingArHint.openInvoices} faktur terbuka
                  
                </p>
              ) : null}
              {editingActivity.recentDocs.length > 0 ? (
                <div className="grid min-w-0 gap-1">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <UsersIcon className="size-3.5" />
                    Dokumen terbaru
                  </p>
                  {editingActivity.recentDocs.map((doc) => (
                    <div
                      key={`${doc.kind}-${doc.number}`}
                      className="flex min-w-0 items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate font-medium tabular-nums">
                        {doc.number} · {doc.kind}
                      </span>
                      <span className="shrink-0 text-muted-foreground">
                        {doc.date} · {doc.statusLabel}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Belum ada penawaran atau pesanan yang memakai nama perusahaan ini.
                </p>
              )}
              <div className="flex flex-wrap gap-2 border-t pt-3">
                {form.status !== "active" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingCustomer.id, "active")}
                  >
                    <CheckCircle2Icon />
                    Aktifkan
                  </Button>
                ) : null}
                {form.status !== "inactive" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingCustomer.id, "inactive")}
                  >
                    <ClockIcon />
                    Nonaktifkan
                  </Button>
                ) : null}
                {form.status !== "blocked" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onSetStatus(editingCustomer.id, "blocked")}
                  >
                    <BanIcon />
                    Blokir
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
