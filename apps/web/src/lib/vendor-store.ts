import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
export const VENDOR_STORAGE_KEY = "starter.procurement.vendors"
export const VENDOR_STORE_EVENT = "starter:vendor-store"

export type VendorStatus = "active" | "on-hold" | "blacklisted"

export type Vendor = {
  id: string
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
  bankName?: string
  bankAccount?: string
  status: VendorStatus
  /** 0 = unrated, otherwise 0–5 */
  rating: number
  tags: string[]
  notes?: string
  updatedAt: string
}

export type VendorStore = {
  vendors: Vendor[]
}

export type VendorSummary = {
  totalCount: number
  activeCount: number
  onHoldCount: number
  blacklistedCount: number
}

export const VENDOR_STATUSES: { label: string; value: VendorStatus }[] = [
  { label: "Aktif", value: "active" },
  { label: "Ditahan", value: "on-hold" },
  { label: "Daftar hitam", value: "blacklisted" },
]

export const VENDOR_CATEGORIES: { label: string; value: string }[] = [
  { label: "Perdagangan Umum", value: "General Trading" },
  { label: "TI & Peralatan", value: "IT & Equipment" },
  { label: "Perlengkapan Kantor", value: "Office Supplies" },
  { label: "Kemasan", value: "Packaging" },
  { label: "Percetakan & Pemasaran", value: "Printing & Marketing" },
  { label: "K3 & APD", value: "Safety & PPE" },
  { label: "Jasa", value: "Services" },
  { label: "Logistik", value: "Logistics" },
]

export const VENDOR_PAYMENT_TERMS: { label: string; value: string }[] = [
  { label: "Bayar di Tempat (COD)", value: "COD" },
  { label: "Tempo 7 hari", value: "NET 7" },
  { label: "Tempo 14 hari", value: "NET 14" },
  { label: "Tempo 30 hari", value: "NET 30" },
  { label: "Tempo 45 hari", value: "NET 45" },
  { label: "Tempo 60 hari", value: "NET 60" },
]

/** Label kategori pemasok (nilai tersimpan = kunci Inggris; nilai bebas ditampilkan apa adanya). */
export function vendorCategoryLabel(value: string): string {
  return VENDOR_CATEGORIES.find((item) => item.value === value)?.label ?? value
}

/** Label termin pembayaran ("NET 30" → "Tempo 30 hari"). */
export function paymentTermsLabel(value: string): string {
  return VENDOR_PAYMENT_TERMS.find((item) => item.value === value)?.label ?? value
}

export function vendorStatusLabel(status: VendorStatus): string {
  return VENDOR_STATUSES.find((item) => item.value === status)?.label ?? status
}

function nowIso(): string {
  return new Date().toISOString()
}

function createVendorId(): string {
  return `vnd_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isVendorStatus(value: unknown): value is VendorStatus {
  return value === "active" || value === "on-hold" || value === "blacklisted"
}

export function nextVendorCode(vendors: Vendor[]): string {
  let max = 0
  for (const item of vendors) {
    const match = /^VND-(\d+)$/i.exec(item.code.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `VND-${String(max + 1).padStart(3, "0")}`
}

export function createSeedVendorStore(): VendorStore  {
  if (isSeedBlank()) return { vendors: [] }
  const vendors: Vendor[] = [
    {
      id: "vnd_seed_01",
      code: "VND-001",
      name: "PrintHouse Bali",
      category: "Printing & Marketing",
      contactPerson: "Made Wirawan",
      email: "orders@printhousebali.example.id",
      phone: "+62 361 555 0101",
      city: "Denpasar",
      address: "Jl. Teuku Umar No. 88, Denpasar, Bali",
      taxId: "01.234.567.8-905.000",
      paymentTerms: "NET 30",
      bankName: "BCA",
      bankAccount: "0401234567",
      status: "active",
      rating: 4.8,
      tags: ["printing", "events"],
      notes: "Awarded RFQ-2004 for trade-show materials.",
      updatedAt: "2026-10-10T10:00:00.000Z",
    },
    {
      id: "vnd_seed_02",
      code: "VND-002",
      name: "TechSource Asia",
      category: "IT & Equipment",
      contactPerson: "Sarah Lim",
      email: "sales@techsourceasia.example.com",
      phone: "+62 21 555 0142",
      city: "Jakarta",
      address: "Jl. Sudirman Kav. 21, Jakarta Selatan",
      taxId: "02.345.678.9-012.000",
      paymentTerms: "NET 30",
      bankName: "Mandiri",
      bankAccount: "1370012345678",
      status: "active",
      rating: 4.6,
      tags: ["laptops", "hardware"],
      notes: "Supplying laptops and docks on PO-3002.",
      updatedAt: "2026-10-18T14:20:00.000Z",
    },
    {
      id: "vnd_seed_03",
      code: "VND-003",
      name: "SafetyFirst Supplies",
      category: "Safety & PPE",
      contactPerson: "Budi Santoso",
      email: "order@safetyfirst.example.id",
      phone: "+62 21 555 0177",
      city: "Tangerang",
      address: "Jl. Raya Serpong KM 7, Tangerang",
      taxId: "01.987.654.3-451.000",
      paymentTerms: "NET 14",
      bankName: "BRI",
      bankAccount: "034101000123456",
      status: "active",
      rating: 4.9,
      tags: ["ppe", "safety"],
      notes: "PPE restock fully received on PO-3003.",
      updatedAt: "2026-10-19T09:00:00.000Z",
    },
    {
      id: "vnd_seed_04",
      code: "VND-004",
      name: "Warehouse Pro",
      category: "Packaging",
      contactPerson: "Dewi Lestari",
      email: "hello@warehousepro.example.id",
      phone: "+62 21 555 0190",
      city: "Bekasi",
      address: "Kawasan Industri MM2100, Bekasi",
      taxId: "03.456.789.0-431.000",
      paymentTerms: "NET 30",
      bankName: "BNI",
      bankAccount: "0234567890",
      status: "active",
      rating: 4.4,
      tags: ["packaging", "warehouse"],
      updatedAt: "2026-10-19T16:00:00.000Z",
    },
    {
      id: "vnd_seed_05",
      code: "VND-005",
      name: "OfficeNest",
      category: "Office Supplies",
      contactPerson: "Rina Prasetyo",
      email: "sales@officenest.example.id",
      phone: "+62 21 555 0113",
      city: "Jakarta",
      address: "Jl. Kebon Jeruk No. 12, Jakarta Barat",
      taxId: "01.567.890.1-038.000",
      paymentTerms: "NET 14",
      bankName: "BCA",
      bankAccount: "2851234567",
      status: "active",
      rating: 4.2,
      tags: ["stationery", "office"],
      notes: "Q3 stationery order closed on PO-3005.",
      updatedAt: "2026-09-28T11:00:00.000Z",
    },
    {
      id: "vnd_seed_06",
      code: "VND-006",
      name: "IndoProtect",
      category: "Safety & PPE",
      contactPerson: "Agus Hartono",
      email: "sales@indoprotect.example.id",
      phone: "+62 31 555 0166",
      city: "Surabaya",
      address: "Jl. Rungkut Industri IV No. 5, Surabaya",
      taxId: "02.678.901.2-609.000",
      paymentTerms: "NET 30",
      status: "on-hold",
      rating: 3.6,
      tags: ["ppe"],
      notes: "On hold pending price and quality review after RFQ-2002.",
      updatedAt: "2026-10-19T08:20:00.000Z",
    },
    {
      id: "vnd_seed_07",
      code: "VND-007",
      name: "SignCraft",
      category: "Printing & Marketing",
      contactPerson: "Kadek Ari",
      email: "studio@signcraft.example.id",
      phone: "+62 361 555 0129",
      city: "Denpasar",
      address: "Jl. Gatot Subroto Timur No. 45, Denpasar, Bali",
      taxId: "01.789.012.3-905.000",
      paymentTerms: "NET 14",
      status: "active",
      rating: 4.5,
      tags: ["signage", "printing"],
      notes: "Quoted on RFQ-2004 for trade-show materials.",
      updatedAt: "2026-10-09T14:30:00.000Z",
    },
    {
      id: "vnd_seed_08",
      code: "VND-008",
      name: "PackRight ID",
      category: "Packaging",
      contactPerson: "Fajar Nugroho",
      email: "order@packright.example.id",
      phone: "+62 24 555 0138",
      city: "Semarang",
      address: "Jl. Industri Raya No. 19, Semarang",
      taxId: "02.890.123.4-503.000",
      paymentTerms: "NET 30",
      status: "active",
      rating: 4.1,
      tags: ["packaging"],
      notes: "Invited on RFQ-2003 for pallet wrap film.",
      updatedAt: "2026-10-19T15:10:00.000Z",
    },
    {
      id: "vnd_seed_09",
      code: "VND-009",
      name: "Nova Hardware",
      category: "IT & Equipment",
      contactPerson: "Kevin Tan",
      email: "b2b@novahardware.example.com",
      phone: "+62 21 555 0155",
      city: "Jakarta",
      address: "Jl. Mangga Dua Raya No. 8, Jakarta Utara",
      taxId: "03.901.234.5-042.000",
      paymentTerms: "NET 30",
      status: "active",
      rating: 4.3,
      tags: ["hardware", "it"],
      notes: "Invited on RFQ-2001 for laptops and docks.",
      updatedAt: "2026-10-17T09:30:00.000Z",
    },
    {
      id: "vnd_seed_10",
      code: "VND-010",
      name: "ByteSupply Co.",
      category: "IT & Equipment",
      contactPerson: "Linda Chen",
      email: "sales@bytesupply.example.com",
      phone: "+62 21 555 0181",
      city: "Jakarta",
      address: "Jl. Hayam Wuruk No. 33, Jakarta Barat",
      taxId: "01.012.345.6-038.000",
      paymentTerms: "NET 14",
      status: "active",
      rating: 4.0,
      tags: ["it", "accessories"],
      notes: "Invited on RFQ-2001 for laptops and docks.",
      updatedAt: "2026-10-17T09:30:00.000Z",
    },
    {
      id: "vnd_seed_11",
      code: "VND-011",
      name: "QuickFix Trading",
      category: "General Trading",
      contactPerson: "—",
      email: "contact@quickfixtrading.example.id",
      phone: "+62 21 555 0107",
      city: "Jakarta",
      address: "Jl. Pluit Raya No. 2, Jakarta Utara",
      taxId: "02.123.456.7-042.000",
      paymentTerms: "COD",
      status: "blacklisted",
      rating: 1.8,
      tags: ["blocked"],
      notes: "Blacklisted after repeated late and incomplete deliveries.",
      updatedAt: "2026-09-15T10:00:00.000Z",
    },
  ]
  return { vendors }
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

function clampRating(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(5, Math.round(n * 10) / 10)
}

function normalizeVendor(raw: Partial<Vendor> & { id: string }): Vendor | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  if (!name) return null
  return {
    id: raw.id,
    code: String(raw.code || "").trim() || "—",
    name,
    category: String(raw.category || "General Trading").trim() || "General Trading",
    contactPerson: String(raw.contactPerson || "").trim(),
    email: String(raw.email || "").trim(),
    phone: String(raw.phone || "").trim(),
    city: String(raw.city || "").trim(),
    address: String(raw.address || "").trim(),
    taxId: String(raw.taxId || "").trim(),
    paymentTerms: String(raw.paymentTerms || "NET 30").trim() || "NET 30",
    bankName: raw.bankName ? String(raw.bankName).trim() || undefined : undefined,
    bankAccount: raw.bankAccount ? String(raw.bankAccount).trim() || undefined : undefined,
    status: isVendorStatus(raw.status) ? raw.status : "active",
    rating: clampRating(raw.rating),
    tags: normalizeTags(raw.tags),
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistVendorStore(store: VendorStore) {
  localStorage.setItem(VENDOR_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(VENDOR_STORAGE_KEY, store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(VENDOR_STORE_EVENT))
  }
}

export function loadVendorStore(): VendorStore {
  try {
    const raw = localStorage.getItem(VENDOR_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { vendors: [] }
      const seed = createSeedVendorStore()
      persistVendorStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<VendorStore>
    const vendors = Array.isArray(parsed.vendors)
      ? parsed.vendors
          .map((row) => normalizeVendor(row as Partial<Vendor> & { id: string }))
          .filter((item): item is Vendor => Boolean(item))
      : []
    if (vendors.length === 0) {
      if (isSeedBlank()) return { vendors: [] }
      const seed = createSeedVendorStore()
      persistVendorStore(seed)
      return seed
    }
    return { vendors }
  } catch {
    if (isSeedBlank()) return { vendors: [] }
    const seed = createSeedVendorStore()
    persistVendorStore(seed)
    return seed
  }
}

export function sortVendorsByName(vendors: Vendor[]): Vendor[] {
  return [...vendors].sort((a, b) => a.name.localeCompare(b.name))
}

export function summarizeVendors(vendors: Vendor[]): VendorSummary {
  return {
    totalCount: vendors.length,
    activeCount: vendors.filter((item) => item.status === "active").length,
    onHoldCount: vendors.filter((item) => item.status === "on-hold").length,
    blacklistedCount: vendors.filter((item) => item.status === "blacklisted").length,
  }
}

/** Active vendor names for optional PO/RFQ dropdowns (read-only helper). */
export function listActiveVendorNames(): string[] {
  try {
    return sortVendorsByName(loadVendorStore().vendors)
      .filter((item) => item.status === "active")
      .map((item) => item.name)
  } catch {
    return []
  }
}

export type VendorInput = {
  code?: string
  name: string
  category: string
  contactPerson?: string
  email?: string
  phone?: string
  city?: string
  address?: string
  taxId?: string
  paymentTerms: string
  bankName?: string
  bankAccount?: string
  status: VendorStatus
  rating?: number
  tags?: string[] | string
  notes?: string
}

function validateInput(store: VendorStore, input: VendorInput, excludeId?: string): string | null {
  const name = input.name.trim()
  if (!name) return "Vendor name is required"
  const duplicateName = store.vendors.some(
    (item) => item.id !== excludeId && item.name.trim().toLowerCase() === name.toLowerCase(),
  )
  if (duplicateName) return "Vendor name already exists"
  const code = (input.code || "").trim()
  if (code) {
    const duplicateCode = store.vendors.some(
      (item) => item.id !== excludeId && item.code.trim().toLowerCase() === code.toLowerCase(),
    )
    if (duplicateCode) return "Vendor code already exists"
  }
  const email = (input.email || "").trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address"
  return null
}

export function createVendor(store: VendorStore, input: VendorInput): Vendor | { error: string } {
  const error = validateInput(store, input)
  if (error) return { error }
  return {
    id: createVendorId(),
    code: (input.code || "").trim() || nextVendorCode(store.vendors),
    name: input.name.trim(),
    category: input.category.trim() || "General Trading",
    contactPerson: (input.contactPerson || "").trim(),
    email: (input.email || "").trim(),
    phone: (input.phone || "").trim(),
    city: (input.city || "").trim(),
    address: (input.address || "").trim(),
    taxId: (input.taxId || "").trim(),
    paymentTerms: input.paymentTerms.trim() || "NET 30",
    bankName: (input.bankName || "").trim() || undefined,
    bankAccount: (input.bankAccount || "").trim() || undefined,
    status: input.status,
    rating: clampRating(input.rating),
    tags: normalizeTags(input.tags),
    notes: (input.notes || "").trim() || undefined,
    updatedAt: nowIso(),
  }
}

/** Buat pemasok aktif cepat dari combobox (nama saja). Persist ke Manajemen Vendor. */
export function createVendorQuick(name: string): Vendor | { error: string } {
  const store = loadVendorStore()
  const trimmed = name.trim()
  if (!trimmed) return { error: "Nama pemasok wajib diisi" }
  const existing = store.vendors.find(
    (item) => item.name.trim().toLowerCase() === trimmed.toLowerCase(),
  )
  if (existing) return existing
  const created = createVendor(store, {
    name: trimmed,
    category: "General Trading",
    paymentTerms: "NET 30",
    status: "active",
  })
  if ("error" in created) return created
  persistVendorStore({ vendors: [created, ...store.vendors] })
  return created
}

export function findVendorByIdOrName(
  idOrName: string,
): Vendor | undefined {
  const needle = idOrName.trim()
  if (!needle) return undefined
  const store = loadVendorStore()
  return (
    store.vendors.find((item) => item.id === needle) ??
    store.vendors.find(
      (item) => item.name.trim().toLowerCase() === needle.toLowerCase(),
    )
  )
}

export function updateVendor(store: VendorStore, id: string, input: VendorInput): VendorStore | { error: string } {
  const existing = store.vendors.find((item) => item.id === id)
  if (!existing) return { error: "Pemasok tidak ditemukan" }
  const error = validateInput(store, input, id)
  if (error) return { error }
  return {
    vendors: store.vendors.map((item) =>
      item.id === id
        ? {
            ...item,
            code: (input.code || "").trim() || existing.code,
            name: input.name.trim(),
            category: input.category.trim() || "General Trading",
            contactPerson: (input.contactPerson || "").trim(),
            email: (input.email || "").trim(),
            phone: (input.phone || "").trim(),
            city: (input.city || "").trim(),
            address: (input.address || "").trim(),
            taxId: (input.taxId || "").trim(),
            paymentTerms: input.paymentTerms.trim() || "NET 30",
            bankName: (input.bankName || "").trim() || undefined,
            bankAccount: (input.bankAccount || "").trim() || undefined,
            status: input.status,
            rating: clampRating(input.rating),
            tags: normalizeTags(input.tags),
            notes: (input.notes || "").trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deleteVendor(store: VendorStore, id: string): VendorStore | { error: string } {
  const existing = store.vendors.find((item) => item.id === id)
  if (!existing) return { error: "Pemasok tidak ditemukan" }
  return { vendors: store.vendors.filter((item) => item.id !== id) }
}

export function setVendorStatus(store: VendorStore, id: string, status: VendorStatus): VendorStore | { error: string } {
  const existing = store.vendors.find((item) => item.id === id)
  if (!existing) return { error: "Pemasok tidak ditemukan" }
  if (existing.status === status) return store
  return {
    vendors: store.vendors.map((item) => (item.id === id ? { ...item, status, updatedAt: nowIso() } : item)),
  }
}

export type VendorImportMode = "skip" | "update"

export type VendorImportDraft = VendorInput & { legacyId?: number; line?: number }

export type VendorImportApplyResult = {
  store: VendorStore
  created: number
  updated: number
  skipped: number
  errors: Array<{ line?: number; message: string }>
}

/** Parse Alfarizqi ETL JSON (`vendors-alfarizqi.json`) or `{ vendors: [...] }`. */
export function parseVendorsImportJson(text: string): {
  drafts: VendorImportDraft[]
  errors: Array<{ line?: number; message: string }>
} {
  const errors: Array<{ line?: number; message: string }> = []
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { drafts: [], errors: [{ message: "JSON tidak valid." }] }
  }
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { vendors?: unknown }).vendors)
      ? ((raw as { vendors: unknown[] }).vendors)
      : null
  if (!list) {
    return {
      drafts: [],
      errors: [{ message: "Harus berupa array vendor atau { vendors: [...] }." }],
    }
  }
  const drafts: VendorImportDraft[] = []
  list.forEach((row, i) => {
    if (!row || typeof row !== "object") {
      errors.push({ line: i + 1, message: "Baris bukan objek." })
      return
    }
    const r = row as Record<string, unknown>
    const name = String(r.name ?? "").trim()
    if (!name) {
      errors.push({ line: i + 1, message: "Nama pemasok kosong." })
      return
    }
    const statusRaw = String(r.status ?? "active").trim()
    const status: VendorStatus = isVendorStatus(statusRaw) ? statusRaw : "active"
    drafts.push({
      code: String(r.code ?? "").trim() || undefined,
      name,
      category: String(r.category ?? "General Trading").trim() || "General Trading",
      contactPerson: String(r.contactPerson ?? r.contact_person ?? "").trim(),
      email: String(r.email ?? "").trim(),
      phone: String(r.phone ?? "").trim(),
      city: String(r.city ?? "").trim(),
      address: String(r.address ?? "").trim(),
      taxId: String(r.taxId ?? r.tax_id ?? "").trim(),
      paymentTerms: String(r.paymentTerms ?? r.payment_terms ?? "NET 30").trim() || "NET 30",
      bankName: String(r.bankName ?? r.bank_name ?? "").trim() || undefined,
      bankAccount: String(r.bankAccount ?? r.bank_account ?? "").trim() || undefined,
      status,
      rating: clampRating(r.rating),
      tags: normalizeTags(r.tags ?? ["alfarizqi-import"]),
      notes: String(r.notes ?? "").trim() || undefined,
      legacyId: Number(r.legacyId ?? r.legacy_id) || undefined,
      line: i + 1,
    })
  })
  return { drafts, errors }
}

/** Merge Alfarizqi suppliers → vendors (match by code, then name). */
export function applyVendorImport(
  store: VendorStore,
  drafts: VendorImportDraft[],
  mode: VendorImportMode = "skip",
): VendorImportApplyResult {
  let next: VendorStore = { vendors: [...store.vendors] }
  let created = 0
  let updated = 0
  let skipped = 0
  const errors: Array<{ line?: number; message: string }> = []

  for (const draft of drafts) {
    const codeKey = (draft.code || "").trim().toLowerCase()
    const nameKey = draft.name.trim().toLowerCase()
    const existing =
      next.vendors.find((v) => codeKey && v.code.trim().toLowerCase() === codeKey) ||
      next.vendors.find((v) => v.name.trim().toLowerCase() === nameKey)

    if (existing) {
      if (mode === "skip") {
        skipped += 1
        continue
      }
      const result = updateVendor(next, existing.id, {
        ...draft,
        code: draft.code || existing.code,
      })
      if ("error" in result) {
        errors.push({ line: draft.line, message: result.error })
        continue
      }
      next = result
      updated += 1
      continue
    }

    const createdVendor = createVendor(next, draft)
    if ("error" in createdVendor) {
      errors.push({ line: draft.line, message: createdVendor.error })
      continue
    }
    next = { vendors: [...next.vendors, createdVendor] }
    created += 1
  }

  return { store: next, created, updated, skipped, errors }
}
