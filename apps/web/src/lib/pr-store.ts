import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"

export const PR_STORAGE_KEY = "starter.procurement.pr"

export type PrStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "rejected"
  | "ordered"

export type PrLine = {
  id: string
  description: string
  quantity: number
  unit: string
  estimatedPrice: number
}

export type PurchaseRequisition = {
  id: string
  number: string
  requester: string
  department: string
  date: string
  status: PrStatus
  currency: CurrencyCode
  lines: PrLine[]
  notes?: string
  updatedAt: string
}

export type PrStore = {
  requisitions: PurchaseRequisition[]
}

export type PrSummary = {
  openCount: number
  pendingApprovalCount: number
  approvedThisMonthCount: number
  openTotal: number
  pendingTotal: number
  approvedThisMonthTotal: number
  currency: CurrencyCode
}

export const PR_STATUSES: {
  label: string
  value: PrStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Submitted", value: "submitted" },
  { label: "Disetujui", value: "approved" },
  { label: "Ditolak", value: "rejected" },
  { label: "Sudah dipesan", value: "ordered" },
]

export const PR_DEPARTMENTS = [
  "Operations",
  "IT",
  "Finance",
  "Warehouse",
  "Marketing",
  "HR",
] as const

export function prStatusLabel(status: PrStatus): string {
  return PR_STATUSES.find((item) => item.value === status)?.label ?? status
}

export function formatPrMoney(
  amount: number,
  currency: CurrencyCode,
): string {
  const option =
    CURRENCY_OPTIONS.find((item) => item.code === currency) ??
    CURRENCY_OPTIONS[0]
  return formatMoney(amount, {
    code: currency,
    locale: option.defaultLocale,
  })
}

export function prLineTotal(line: PrLine): number {
  return Math.max(0, line.quantity) * Math.max(0, line.estimatedPrice)
}

export function prTotal(requisition: PurchaseRequisition): number {
  const sum = requisition.lines.reduce(
    (acc, line) => acc + prLineTotal(line),
    0,
  )
  return roundMoney(sum, { code: requisition.currency, locale: "" })
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createPrId(): string {
  return `pr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `prl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isPrStatus(value: unknown): value is PrStatus {
  return (
    value === "draft" ||
    value === "submitted" ||
    value === "approved" ||
    value === "rejected" ||
    value === "ordered"
  )
}

function isCurrencyCode(value: unknown): value is CurrencyCode {
  return CURRENCY_OPTIONS.some((option) => option.code === value)
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

export function nextPrNumber(requisitions: PurchaseRequisition[]): string {
  let max = 1000
  for (const item of requisitions) {
    const match = /^PR-(\d+)$/i.exec(item.number.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `PR-${max + 1}`
}

export function createSeedPrStore(): PrStore  {
  if (isSeedBlank()) return { requisitions: [] }
  const currency = loadCurrencySettings().code

  const requisitions: PurchaseRequisition[] = [
    {
      id: "pr_seed_01",
      number: "PR-1001",
      requester: "Ayu Lestari",
      department: "Operations",
      date: "2026-10-18",
      status: "submitted",
      currency,
      notes: "Restock for Q4 field kits",
      lines: [
        {
          id: "prl_seed_01a",
          description: "Safety gloves — nitrile L",
          quantity: 40,
          unit: "box",
          estimatedPrice: 18.5,
        },
        {
          id: "prl_seed_01b",
          description: "Cable ties assortment",
          quantity: 20,
          unit: "pack",
          estimatedPrice: 6.25,
        },
      ],
      updatedAt: "2026-10-18T10:20:00.000Z",
    },
    {
      id: "pr_seed_02",
      number: "PR-1002",
      requester: "Budi Santoso",
      department: "IT",
      date: "2026-10-15",
      status: "approved",
      currency,
      notes: "Replace aging laptops for support desk",
      lines: [
        {
          id: "prl_seed_02a",
          description: 'Laptop 14" business',
          quantity: 3,
          unit: "pcs",
          estimatedPrice: 1_150,
        },
        {
          id: "prl_seed_02b",
          description: "USB-C docking station",
          quantity: 3,
          unit: "pcs",
          estimatedPrice: 189,
        },
      ],
      updatedAt: "2026-10-16T08:05:00.000Z",
    },
    {
      id: "pr_seed_03",
      number: "PR-1003",
      requester: "Citra Dewi",
      department: "Warehouse",
      date: "2026-10-19",
      status: "draft",
      currency,
      lines: [
        {
          id: "prl_seed_03a",
          description: "Pallet wrap film 500mm",
          quantity: 12,
          unit: "roll",
          estimatedPrice: 42,
        },
      ],
      updatedAt: "2026-10-19T14:00:00.000Z",
    },
    {
      id: "pr_seed_04",
      number: "PR-1004",
      requester: "Dimas Pratama",
      department: "Marketing",
      date: "2026-09-28",
      status: "ordered",
      currency,
      notes: "Converted to PO-2204",
      lines: [
        {
          id: "prl_seed_04a",
          description: "Trade-show banner stand",
          quantity: 4,
          unit: "pcs",
          estimatedPrice: 95,
        },
        {
          id: "prl_seed_04b",
          description: "Brochures — A5 gloss",
          quantity: 2_000,
          unit: "pcs",
          estimatedPrice: 0.18,
        },
      ],
      updatedAt: "2026-10-02T11:30:00.000Z",
    },
    {
      id: "pr_seed_05",
      number: "PR-1005",
      requester: "Eka Wijaya",
      department: "Finance",
      date: "2026-10-12",
      status: "rejected",
      currency,
      notes: "Budget deferred to next quarter",
      lines: [
        {
          id: "prl_seed_05a",
          description: "Ergonomic office chair",
          quantity: 6,
          unit: "pcs",
          estimatedPrice: 320,
        },
      ],
      updatedAt: "2026-10-13T09:45:00.000Z",
    },
    {
      id: "pr_seed_06",
      number: "PR-1006",
      requester: "Farah Nabila",
      department: "HR",
      date: "2026-10-20",
      status: "submitted",
      currency,
      lines: [
        {
          id: "prl_seed_06a",
          description: "Onboarding welcome kits",
          quantity: 25,
          unit: "set",
          estimatedPrice: 28,
        },
        {
          id: "prl_seed_06b",
          description: "Name badge holders",
          quantity: 50,
          unit: "pcs",
          estimatedPrice: 3.5,
        },
      ],
      updatedAt: "2026-10-20T07:15:00.000Z",
    },
  ]

  return { requisitions }
}

function normalizeLine(
  raw: Partial<PrLine> & { id?: string },
  currency: CurrencyCode,
): PrLine | null {
  const description = String(raw.description || "").trim()
  if (!description) return null
  const quantity = Math.max(0, Number(raw.quantity) || 0)
  const estimatedPrice = Math.max(
    0,
    roundMoney(Number(raw.estimatedPrice) || 0, {
      code: currency,
      locale: "",
    }),
  )
  return {
    id: raw.id ? String(raw.id) : createLineId(),
    description,
    quantity,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    estimatedPrice,
  }
}

function normalizeRequisition(
  raw: Partial<PurchaseRequisition> & { id: string },
): PurchaseRequisition | null {
  if (!raw.id || !raw.number) return null
  const currency = isCurrencyCode(raw.currency)
    ? raw.currency
    : loadCurrencySettings().code
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) =>
          normalizeLine(line as Partial<PrLine> & { id?: string }, currency),
        )
        .filter((line): line is PrLine => Boolean(line))
    : []

  return {
    id: raw.id,
    number: String(raw.number).trim(),
    requester: String(raw.requester || "").trim() || "Unknown",
    department: String(raw.department || "").trim() || "General",
    date: String(raw.date || today()).slice(0, 10),
    status: isPrStatus(raw.status) ? raw.status : "draft",
    currency,
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistPrStore(store: PrStore) {
  localStorage.setItem(PR_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(PR_STORAGE_KEY, store)
}

export function loadPrStore(): PrStore {
  try {
    const raw = localStorage.getItem(PR_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { requisitions: [] }
      const seed = createSeedPrStore()
      persistPrStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<PrStore>
    const requisitions = Array.isArray(parsed.requisitions)
      ? parsed.requisitions
          .map((row) =>
            normalizeRequisition(
              row as Partial<PurchaseRequisition> & { id: string },
            ),
          )
          .filter((item): item is PurchaseRequisition => Boolean(item))
      : []

    if (requisitions.length === 0) {
      if (isSeedBlank()) return { requisitions: [] }
      const seed = createSeedPrStore()
      persistPrStore(seed)
      return seed
    }

    return { requisitions }
  } catch {
    if (isSeedBlank()) return { requisitions: [] }
    const seed = createSeedPrStore()
    persistPrStore(seed)
    return seed
  }
}

export function sortRequisitionsNewestFirst(
  requisitions: PurchaseRequisition[],
): PurchaseRequisition[] {
  return [...requisitions].sort((a, b) => {
    const byDate = b.date.localeCompare(a.date)
    if (byDate !== 0) return byDate
    return b.number.localeCompare(a.number)
  })
}

export function summarizePr(
  requisitions: PurchaseRequisition[],
  workspaceCurrency: CurrencyCode = loadCurrencySettings().code,
): PrSummary {
  const matching = requisitions.filter(
    (item) => item.currency === workspaceCurrency,
  )

  const open = matching.filter(
    (item) => item.status === "draft" || item.status === "submitted",
  )
  const pending = matching.filter((item) => item.status === "submitted")
  const approvedThisMonth = matching.filter(
    (item) =>
      (item.status === "approved" || item.status === "ordered") &&
      isSameMonth(item.date),
  )

  return {
    openCount: open.length,
    pendingApprovalCount: pending.length,
    approvedThisMonthCount: approvedThisMonth.length,
    openTotal: open.reduce((sum, item) => sum + prTotal(item), 0),
    pendingTotal: pending.reduce((sum, item) => sum + prTotal(item), 0),
    approvedThisMonthTotal: approvedThisMonth.reduce(
      (sum, item) => sum + prTotal(item),
      0,
    ),
    currency: workspaceCurrency,
  }
}

export function createPurchaseRequisition(input: {
  number: string
  requester: string
  department: string
  date: string
  status?: PrStatus
  currency: CurrencyCode
  lines: Array<{
    description: string
    quantity: number
    unit: string
    estimatedPrice: number
  }>
  notes?: string
}): PurchaseRequisition | { error: string } {
  const number = input.number.trim()
  const requester = input.requester.trim()
  const department = input.department.trim()
  if (!number) return { error: "Nomor PR wajib diisi" }
  if (!requester) return { error: "Pemohon wajib diisi" }
  if (!department) return { error: "Departemen wajib diisi" }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : loadCurrencySettings().code

  const lines: PrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line, currency)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  return {
    id: createPrId(),
    number,
    requester,
    department,
    date: (input.date || today()).slice(0, 10),
    status: input.status ?? "draft",
    currency,
    lines,
    notes: input.notes?.trim() || undefined,
    updatedAt: nowIso(),
  }
}

export function updatePurchaseRequisition(
  store: PrStore,
  id: string,
  input: {
    number: string
    requester: string
    department: string
    date: string
    status: PrStatus
    currency: CurrencyCode
    lines: Array<{
      id?: string
      description: string
      quantity: number
      unit: string
      estimatedPrice: number
    }>
    notes?: string
  },
): PrStore | { error: string } {
  const existing = store.requisitions.find((item) => item.id === id)
  if (!existing) return { error: "Permintaan pembelian tidak ditemukan" }

  if (existing.status !== "draft" && existing.status !== "rejected") {
    return { error: "Hanya PR draf atau ditolak yang bisa diubah" }
  }

  const number = input.number.trim()
  const requester = input.requester.trim()
  const department = input.department.trim()
  if (!number) return { error: "Nomor PR wajib diisi" }
  if (!requester) return { error: "Pemohon wajib diisi" }
  if (!department) return { error: "Departemen wajib diisi" }

  const duplicate = store.requisitions.some(
    (item) =>
      item.id !== id &&
      item.number.trim().toLowerCase() === number.toLowerCase(),
  )
  if (duplicate) return { error: "Nomor PR sudah ada" }

  const currency = isCurrencyCode(input.currency)
    ? input.currency
    : existing.currency

  const lines: PrLine[] = []
  for (const line of input.lines) {
    const normalized = normalizeLine(line, currency)
    if (normalized) lines.push(normalized)
  }
  if (lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item" }
  }

  const status =
    existing.status === "rejected" && input.status === "draft"
      ? "draft"
      : existing.status === "rejected"
        ? "rejected"
        : input.status === "draft" || input.status === "submitted"
          ? input.status
          : "draft"

  return {
    requisitions: store.requisitions.map((item) =>
      item.id === id
        ? {
            ...item,
            number,
            requester,
            department,
            date: (input.date || today()).slice(0, 10),
            status,
            currency,
            lines,
            notes: input.notes?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}

export function deletePurchaseRequisition(
  store: PrStore,
  id: string,
): PrStore | { error: string } {
  const existing = store.requisitions.find((item) => item.id === id)
  if (!existing) return { error: "Permintaan pembelian tidak ditemukan" }
  if (existing.status === "ordered") {
    return { error: "PR yang sudah dipesan tidak bisa dihapus" }
  }
  return {
    requisitions: store.requisitions.filter((item) => item.id !== id),
  }
}

function setPrStatus(
  store: PrStore,
  id: string,
  nextStatus: PrStatus,
  allowedFrom: PrStatus[],
): PrStore | { error: string } {
  const existing = store.requisitions.find((item) => item.id === id)
  if (!existing) return { error: "Permintaan pembelian tidak ditemukan" }
  if (!allowedFrom.includes(existing.status)) {
    return {
      error: `PR berstatus ${prStatusLabel(existing.status)} tidak bisa dipindah ke ${prStatusLabel(nextStatus)}`,
    }
  }
  return {
    requisitions: store.requisitions.map((item) =>
      item.id === id
        ? { ...item, status: nextStatus, updatedAt: nowIso() }
        : item,
    ),
  }
}

export function submitPurchaseRequisition(
  store: PrStore,
  id: string,
): PrStore | { error: string } {
  const existing = store.requisitions.find((item) => item.id === id)
  if (!existing) return { error: "Permintaan pembelian tidak ditemukan" }
  if (existing.lines.length === 0) {
    return { error: "Tambahkan minimal satu baris item sebelum mengajukan" }
  }
  return setPrStatus(store, id, "submitted", ["draft", "rejected"])
}

export function approvePurchaseRequisition(
  store: PrStore,
  id: string,
): PrStore | { error: string } {
  return setPrStatus(store, id, "approved", ["submitted"])
}

export function rejectPurchaseRequisition(
  store: PrStore,
  id: string,
): PrStore | { error: string } {
  return setPrStatus(store, id, "rejected", ["submitted"])
}

export function markPurchaseRequisitionOrdered(
  store: PrStore,
  id: string,
): PrStore | { error: string } {
  return setPrStatus(store, id, "ordered", ["approved"])
}

export function canEditPr(status: PrStatus): boolean {
  return status === "draft" || status === "rejected"
}

export function canSubmitPr(status: PrStatus): boolean {
  return status === "draft" || status === "rejected"
}

export function canApproveOrRejectPr(status: PrStatus): boolean {
  return status === "submitted"
}

export function canConvertPrToPo(status: PrStatus): boolean {
  return status === "approved"
}
