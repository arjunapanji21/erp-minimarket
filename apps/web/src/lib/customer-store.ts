import { roundMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"


export const CUSTOMER_STORAGE_KEY = "starter.sales.customers"
export const CUSTOMER_STORE_EVENT = "starter:customer-store"

export type CustomerStatus = "active" | "inactive" | "blocked"
export type CustomerType =
  | "retail"
  | "wholesale"
  | "corporate"
  | "distributor"
  | "individual"

export type Customer = {
  id: string
  code: string
  /** Company / customer name (master record name). */
  name: string
  type: CustomerType
  contactPerson: string
  email: string
  phone: string
  city: string
  address: string
  taxId: string
  paymentTerms: string
  creditLimit: number
  status: CustomerStatus
  tags: string[]
  notes?: string
  /** Lead this customer was converted from, if any (prefill only; lead is never mutated). */
  sourceLeadId?: string
  updatedAt: string
}

export type CustomerStore = {
  customers: Customer[]
}

export type CustomerSummary = {
  totalCount: number
  activeCount: number
  inactiveCount: number
  blockedCount: number
}

export const CUSTOMER_STATUSES: { label: string; value: CustomerStatus }[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
  { label: "Diblokir", value: "blocked" },
]

export const CUSTOMER_TYPES: { label: string; value: CustomerType }[] = [
  { label: "Eceran", value: "retail" },
  { label: "Grosir", value: "wholesale" },
  { label: "Korporat", value: "corporate" },
  { label: "Distributor", value: "distributor" },
  { label: "Perorangan", value: "individual" },
]

export const CUSTOMER_PAYMENT_TERMS: { label: string; value: string }[] = [
  { label: "Bayar di Tempat (COD)", value: "COD" },
  { label: "Tempo 14 hari", value: "NET 14" },
  { label: "Tempo 30 hari", value: "NET 30" },
  { label: "Tempo 45 hari", value: "NET 45" },
]

export function customerStatusLabel(status: CustomerStatus): string {
  return CUSTOMER_STATUSES.find((item) => item.value === status)?.label ?? status
}

export function customerTypeLabel(type: CustomerType): string {
  return CUSTOMER_TYPES.find((item) => item.value === type)?.label ?? type
}

function nowIso(): string {
  return new Date().toISOString()
}

function createCustomerId(): string {
  return `cust_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isCustomerStatus(value: unknown): value is CustomerStatus {
  return value === "active" || value === "inactive" || value === "blocked"
}

function isCustomerType(value: unknown): value is CustomerType {
  return CUSTOMER_TYPES.some((item) => item.value === value)
}

export function nextCustomerCode(customers: Customer[]): string {
  let max = 0
  for (const item of customers) {
    const match = /^CUST-(\d+)$/i.exec(item.code.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `CUST-${String(max + 1).padStart(3, "0")}`
}

export function createSeedCustomerStore(): CustomerStore  {
  if (isSeedBlank()) return { customers: [] }
  const customers: Customer[] = [
    {
      id: "cust_seed_01",
      code: "CUST-001",
      name: "Kopi Nusantara Group",
      type: "corporate",
      contactPerson: "Dewi Anggraini",
      email: "dewi@kopinusantara.example.id",
      phone: "+62 812 5550 101",
      city: "Jakarta",
      address: "Jl. Kemang Raya No. 21, Jakarta Selatan",
      taxId: "01.345.678.9-012.000",
      paymentTerms: "NET 30",
      creditLimit: 50000,
      status: "active",
      tags: ["cafe", "pos"],
      notes: "POS rollout for 3 cafés (lead in pipeline).",
      updatedAt: "2026-10-20T09:30:00.000Z",
    },
    {
      id: "cust_seed_02",
      code: "CUST-002",
      name: "TechSource Asia",
      type: "wholesale",
      contactPerson: "Kevin Tan",
      email: "kevin@techsourceasia.example.com",
      phone: "+62 21 555 0107",
      city: "Jakarta",
      address: "Jl. Sudirman Kav. 21, Jakarta Selatan",
      taxId: "02.456.789.0-012.000",
      paymentTerms: "NET 30",
      creditLimit: 75000,
      status: "active",
      tags: ["warehouse", "b2b"],
      notes: "Warehouse & procurement suite proposal sent.",
      updatedAt: "2026-10-18T13:00:00.000Z",
    },
    {
      id: "cust_seed_03",
      code: "CUST-003",
      name: "PrintHouse Bali",
      type: "corporate",
      contactPerson: "Agus Hartono",
      email: "agus@printhousebali.example.id",
      phone: "+62 361 555 0109",
      city: "Denpasar",
      address: "Jl. Teuku Umar No. 88, Denpasar, Bali",
      taxId: "01.567.890.1-905.000",
      paymentTerms: "NET 14",
      creditLimit: 25000,
      status: "active",
      tags: ["printing", "multi-branch"],
      updatedAt: "2026-10-20T10:30:00.000Z",
    },
    {
      id: "cust_seed_04",
      code: "CUST-004",
      name: "PT Sari Pangan Distribution",
      type: "distributor",
      contactPerson: "Budi Santoso",
      email: "budi@saripangan.example.id",
      phone: "+62 21 555 0105",
      city: "Jakarta",
      address: "Jl. Daan Mogot KM 12, Jakarta Barat",
      taxId: "03.678.901.2-038.000",
      paymentTerms: "NET 45",
      creditLimit: 120000,
      status: "active",
      tags: ["distribution", "food"],
      notes: "ERP for 2 warehouses — budget approved.",
      updatedAt: "2026-10-18T16:40:00.000Z",
    },
    {
      id: "cust_seed_05",
      code: "CUST-005",
      name: "OfficeNest",
      type: "retail",
      contactPerson: "Fajar Nugroho",
      email: "fajar@officenest.example.id",
      phone: "+62 21 555 0110",
      city: "Jakarta",
      address: "Jl. Kebon Jeruk No. 12, Jakarta Barat",
      taxId: "01.678.901.2-038.000",
      paymentTerms: "NET 14",
      creditLimit: 20000,
      status: "active",
      tags: ["retail", "flagship"],
      notes: "Won lead — flagship store onboarding complete.",
      sourceLeadId: "lead_seed_10",
      updatedAt: "2026-10-12T15:00:00.000Z",
    },
    {
      id: "cust_seed_06",
      code: "CUST-006",
      name: "Harbour Logistics Singapore",
      type: "corporate",
      contactPerson: "Linda Chen",
      email: "linda@harbourlogistics.example.com",
      phone: "+65 6555 0108",
      city: "Singapore",
      address: "8 Marina Boulevard, Singapore",
      taxId: "201912345K",
      paymentTerms: "NET 30",
      creditLimit: 60000,
      status: "active",
      tags: ["logistics", "overseas"],
      updatedAt: "2026-10-16T09:45:00.000Z",
    },
    {
      id: "cust_seed_07",
      code: "CUST-007",
      name: "Apotek Sehat Bersama",
      type: "retail",
      contactPerson: "Rina Prasetyo",
      email: "rina@apoteksehat.example.id",
      phone: "+62 21 555 0103",
      city: "Jakarta",
      address: "Jl. Tebet Raya No. 34, Jakarta Selatan",
      taxId: "02.789.012.3-012.000",
      paymentTerms: "NET 30",
      creditLimit: 40000,
      status: "active",
      tags: ["pharmacy", "chain"],
      updatedAt: "2026-10-19T14:20:00.000Z",
    },
    {
      id: "cust_seed_08",
      code: "CUST-008",
      name: "Bali Mart Retail",
      type: "retail",
      contactPerson: "Kadek Ari",
      email: "kadek@balimart.example.id",
      phone: "+62 361 555 0104",
      city: "Denpasar",
      address: "Jl. Diponegoro No. 150, Denpasar, Bali",
      taxId: "01.890.123.4-905.000",
      paymentTerms: "COD",
      creditLimit: 15000,
      status: "active",
      tags: ["retail", "checkout"],
      updatedAt: "2026-10-20T08:15:00.000Z",
    },
    {
      id: "cust_seed_09",
      code: "CUST-009",
      name: "Ubud Serenity Villas",
      type: "corporate",
      contactPerson: "Made Wirawan",
      email: "made@ubudserenity.example.id",
      phone: "+62 361 555 0102",
      city: "Ubud",
      address: "Jl. Raya Ubud No. 77, Gianyar, Bali",
      taxId: "01.901.234.5-907.000",
      paymentTerms: "NET 30",
      creditLimit: 30000,
      status: "inactive",
      tags: ["hospitality"],
      notes: "Dormant — boutique hotel PMS enquiry, no order yet.",
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
    {
      id: "cust_seed_10",
      code: "CUST-010",
      name: "SafetyFirst Supplies",
      type: "wholesale",
      contactPerson: "Dewi Lestari",
      email: "dewi@safetyfirst.example.id",
      phone: "+62 21 555 0111",
      city: "Tangerang",
      address: "Jl. Raya Serpong KM 7, Tangerang",
      taxId: "01.987.654.3-451.000",
      paymentTerms: "NET 14",
      creditLimit: 25000,
      status: "active",
      tags: ["ppe", "safety"],
      notes: "Won lead — POS + stock taking bundle.",
      sourceLeadId: "lead_seed_11",
      updatedAt: "2026-10-18T17:20:00.000Z",
    },
    {
      id: "cust_seed_11",
      code: "CUST-011",
      name: "QuickFix Trading",
      type: "individual",
      contactPerson: "Tommy Wijaya",
      email: "tommy@quickfixtrading.example.id",
      phone: "+62 21 555 0112",
      city: "Jakarta",
      address: "Jl. Pluit Raya No. 2, Jakarta Utara",
      taxId: "02.123.456.7-042.000",
      paymentTerms: "COD",
      creditLimit: 5000,
      status: "blocked",
      tags: ["blocked"],
      notes: "Blocked — do not extend credit; cash only on review.",
      updatedAt: "2026-09-15T10:00:00.000Z",
    },
  ]
  return { customers }
}

function normalizeTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))]
  }
  if (typeof raw === "string") {
    return [...new Set(raw.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean))]
  }
  return []
}

function normalizeCustomer(raw: Partial<Customer> & { id: string }): Customer | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  if (!name) return null
  const creditLimit = Math.max(0, roundMoney(Number(raw.creditLimit) || 0))
  return {
    id: raw.id,
    code: String(raw.code || "").trim() || "—",
    name,
    type: isCustomerType(raw.type) ? raw.type : "retail",
    contactPerson: String(raw.contactPerson || "").trim(),
    email: String(raw.email || "").trim(),
    phone: String(raw.phone || "").trim(),
    city: String(raw.city || "").trim(),
    address: String(raw.address || "").trim(),
    taxId: String(raw.taxId || "").trim(),
    paymentTerms: String(raw.paymentTerms || "NET 30").trim() || "NET 30",
    creditLimit,
    status: isCustomerStatus(raw.status) ? raw.status : "active",
    tags: normalizeTags(raw.tags),
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    sourceLeadId: raw.sourceLeadId ? String(raw.sourceLeadId).trim() || undefined : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistCustomerStore(store: CustomerStore) {
  localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(CUSTOMER_STORAGE_KEY, store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(CUSTOMER_STORE_EVENT))
  }
}

export function loadCustomerStore(): CustomerStore {
  try {
    const raw = localStorage.getItem(CUSTOMER_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { customers: [] }
      const seed = createSeedCustomerStore()
      persistCustomerStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<CustomerStore>
    const customers = Array.isArray(parsed.customers)
      ? parsed.customers
          .map((row) => normalizeCustomer(row as Partial<Customer> & { id: string }))
          .filter((item): item is Customer => Boolean(item))
      : []
    if (customers.length === 0) {
      if (isSeedBlank()) return { customers: [] }
      const seed = createSeedCustomerStore()
      persistCustomerStore(seed)
      return seed
    }
    return { customers }
  } catch {
    if (isSeedBlank()) return { customers: [] }
    const seed = createSeedCustomerStore()
    persistCustomerStore(seed)
    return seed
  }
}

export function sortCustomersByName(customers: Customer[]): Customer[] {
  return [...customers].sort((a, b) => a.name.localeCompare(b.name))
}

export function summarizeCustomers(customers: Customer[]): CustomerSummary {
  return {
    totalCount: customers.length,
    activeCount: customers.filter((item) => item.status === "active").length,
    inactiveCount: customers.filter((item) => item.status === "inactive").length,
    blockedCount: customers.filter((item) => item.status === "blocked").length,
  }
}

/** Active customer names for optional Sales dropdowns (read-only helper). */
export function listActiveCustomerNames(): string[] {
  try {
    return sortCustomersByName(loadCustomerStore().customers)
      .filter((item) => item.status === "active")
      .map((item) => item.name)
  } catch {
    return []
  }
}

export type CustomerInput = {
  code?: string
  name: string
  type: CustomerType
  contactPerson?: string
  email?: string
  phone?: string
  city?: string
  address?: string
  taxId?: string
  paymentTerms: string
  creditLimit?: number
  status: CustomerStatus
  tags?: string[] | string
  notes?: string
  sourceLeadId?: string
}

function validateInput(store: CustomerStore, input: CustomerInput, excludeId?: string): string | null {
  const name = input.name.trim()
  if (!name) return "Company / customer name is required"
  const duplicateName = store.customers.some(
    (item) => item.id !== excludeId && item.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicateName) return "Customer name already exists"
  const code = (input.code || "").trim()
  if (code) {
    const duplicateCode = store.customers.some(
      (item) => item.id !== excludeId && item.code.trim().toLowerCase() === code.toLowerCase(),
    )
    if (duplicateCode) return "Customer code already exists"
  }
  const email = (input.email || "").trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address"
  const creditLimit = Number(input.creditLimit)
  if (input.creditLimit !== undefined && (!Number.isFinite(creditLimit) || creditLimit < 0)) {
    return "Credit limit must be 0 or greater"
  }
  return null
}

function buildFields(input: CustomerInput) {
  return {
    name: input.name.trim(),
    type: input.type,
    contactPerson: (input.contactPerson || "").trim(),
    email: (input.email || "").trim(),
    phone: (input.phone || "").trim(),
    city: (input.city || "").trim(),
    address: (input.address || "").trim(),
    taxId: (input.taxId || "").trim(),
    paymentTerms: input.paymentTerms.trim() || "NET 30",
    creditLimit: Math.max(0, roundMoney(Number(input.creditLimit) || 0)),
    status: input.status,
    tags: normalizeTags(input.tags),
    notes: (input.notes || "").trim() || undefined,
    sourceLeadId: input.sourceLeadId?.trim() || undefined,
  }
}

export function createCustomer(store: CustomerStore, input: CustomerInput): Customer | { error: string } {
  const error = validateInput(store, input)
  if (error) return { error }
  return {
    id: createCustomerId(),
    code: (input.code || "").trim() || nextCustomerCode(store.customers),
    ...buildFields(input),
    updatedAt: nowIso(),
  }
}

/** Buat pelanggan aktif cepat (POS / combobox). Persist ke Manajemen Pelanggan. */
export function createCustomerQuick(input: {
  name: string
  phone?: string
  email?: string
  type?: CustomerType
}): Customer | { error: string } {
  const store = loadCustomerStore()
  const trimmed = input.name.trim()
  if (!trimmed) return { error: "Nama pelanggan wajib diisi" }
  const phone = (input.phone || "").trim()
  if (phone) {
    const byPhone = store.customers.find(
      (item) => item.phone.replace(/\D/g, "") === phone.replace(/\D/g, ""),
    )
    if (byPhone) return byPhone
  }
  const byName = store.customers.find(
    (item) => item.name.trim().toLowerCase() === trimmed.toLowerCase(),
  )
  if (byName) return byName
  const created = createCustomer(store, {
    name: trimmed,
    type: input.type ?? "retail",
    contactPerson: trimmed,
    phone,
    email: (input.email || "").trim(),
    paymentTerms: "COD",
    status: "active",
    tags: ["quick-create"],
  })
  if ("error" in created) return created
  persistCustomerStore({ customers: [created, ...store.customers] })
  return created
}

export function updateCustomer(store: CustomerStore, id: string, input: CustomerInput): CustomerStore | { error: string } {
  const existing = store.customers.find((item) => item.id === id)
  if (!existing) return { error: "Pelanggan tidak ditemukan" }
  const error = validateInput(store, input, id)
  if (error) return { error }
  return {
    customers: store.customers.map((item) =>
      item.id === id
        ? {
            ...item,
            code: (input.code || "").trim() || existing.code,
            ...buildFields(input),
            // Preserve original lead link when the edit form does not reselect one.
            sourceLeadId: input.sourceLeadId?.trim() || existing.sourceLeadId,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deleteCustomer(store: CustomerStore, id: string): CustomerStore | { error: string } {
  const existing = store.customers.find((item) => item.id === id)
  if (!existing) return { error: "Pelanggan tidak ditemukan" }
  return { customers: store.customers.filter((item) => item.id !== id) }
}

export function setCustomerStatus(store: CustomerStore, id: string, status: CustomerStatus): CustomerStore | { error: string } {
  const existing = store.customers.find((item) => item.id === id)
  if (!existing) return { error: "Pelanggan tidak ditemukan" }
  if (existing.status === status) return store
  return {
    customers: store.customers.map((item) => (item.id === id ? { ...item, status, updatedAt: nowIso() } : item)),
  }
}
