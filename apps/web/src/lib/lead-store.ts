import { roundMoney } from "@/lib/currency-settings"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"


export const LEAD_STORAGE_KEY = "starter.sales.leads"

export type LeadStage =
  | "new"
  | "contacted"
  | "qualified"
  | "proposal"
  | "negotiation"
  | "won"
  | "lost"

export type LeadSource =
  | "website"
  | "referral"
  | "social-media"
  | "walk-in"
  | "ads"
  | "other"

export type LeadTemperature = "hot" | "warm" | "cold"

export type Lead = {
  id: string
  /** Lead / opportunity name. */
  name: string
  company: string
  contactPerson: string
  email: string
  phone: string
  source: LeadSource
  stage: LeadStage
  temperature: LeadTemperature
  estimatedValue: number
  expectedClose: string
  owner: string
  notes?: string
  lostReason?: string
  createdAt: string
  closedAt?: string
  updatedAt: string
}

export type LeadStore = {
  leads: Lead[]
}

export type LeadSummary = {
  totalCount: number
  openCount: number
  openPipelineValue: number
  weightedValue: number
  wonThisMonthCount: number
  wonThisMonthValue: number
  /** Won ÷ closed (won + lost); 0 when nothing closed yet. */
  conversionRate: number
  hotCount: number
}

export const LEAD_STAGES: { label: string; value: LeadStage; probability: number }[] = [
  { label: "Baru", value: "new", probability: 10 },
  { label: "Dihubungi", value: "contacted", probability: 25 },
  { label: "Terkualifikasi", value: "qualified", probability: 50 },
  { label: "Proposal", value: "proposal", probability: 70 },
  { label: "Negosiasi", value: "negotiation", probability: 85 },
  { label: "Menang", value: "won", probability: 100 },
  { label: "Kalah", value: "lost", probability: 0 },
]

export const LEAD_SOURCES: { label: string; value: LeadSource }[] = [
  { label: "Website", value: "website" },
  { label: "Rujukan", value: "referral" },
  { label: "Media Sosial", value: "social-media" },
  { label: "Datang langsung", value: "walk-in" },
  { label: "Iklan", value: "ads" },
  { label: "Lainnya", value: "other" },
]

export const LEAD_TEMPERATURES: { label: string; value: LeadTemperature }[] = [
  { label: "Panas", value: "hot" },
  { label: "Hangat", value: "warm" },
  { label: "Dingin", value: "cold" },
]

export const LEAD_OWNERS = [
  "Ayu Lestari",
  "Bima Prasetyo",
  "Sari Wulandari",
  "Rizky Ramadhan",
]

export function leadStageLabel(stage: LeadStage): string {
  return LEAD_STAGES.find((item) => item.value === stage)?.label ?? stage
}

export function leadSourceLabel(source: LeadSource): string {
  return LEAD_SOURCES.find((item) => item.value === source)?.label ?? source
}

export function leadTemperatureLabel(temperature: LeadTemperature): string {
  return (
    LEAD_TEMPERATURES.find((item) => item.value === temperature)?.label ??
    temperature
  )
}

export function stageProbability(stage: LeadStage): number {
  return LEAD_STAGES.find((item) => item.value === stage)?.probability ?? 0
}

export function weightedLeadValue(lead: Lead): number {
  return roundMoney((lead.estimatedValue * stageProbability(lead.stage)) / 100)
}

export function isOpenLead(lead: Lead): boolean {
  return lead.stage !== "won" && lead.stage !== "lost"
}

export function isTerminalStage(stage: LeadStage): boolean {
  return stage === "won" || stage === "lost"
}

/** Next open stage in pipeline order, or null when already past Negotiation. */
export function nextLeadStage(stage: LeadStage): LeadStage | null {
  const order: LeadStage[] = [
    "new",
    "contacted",
    "qualified",
    "proposal",
    "negotiation",
  ]
  const index = order.indexOf(stage)
  if (index < 0 || index >= order.length - 1) return null
  return order[index + 1]
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createLeadId(): string {
  return `lead_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isLeadStage(value: unknown): value is LeadStage {
  return LEAD_STAGES.some((item) => item.value === value)
}

function isLeadSource(value: unknown): value is LeadSource {
  return LEAD_SOURCES.some((item) => item.value === value)
}

function isLeadTemperature(value: unknown): value is LeadTemperature {
  return value === "hot" || value === "warm" || value === "cold"
}

function isSameMonth(dateStr: string | undefined, reference = new Date()): boolean {
  if (!dateStr) return false
  const date = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return false
  return (
    date.getFullYear() === reference.getFullYear() &&
    date.getMonth() === reference.getMonth()
  )
}

export function createSeedLeadStore(): LeadStore  {
  if (isSeedBlank()) return { leads: [] }
  const leads: Lead[] = [
    {
      id: "lead_seed_01",
      name: "POS rollout for 3 cafés",
      company: "Kopi Nusantara Group",
      contactPerson: "Dewi Anggraini",
      email: "dewi@kopinusantara.example.id",
      phone: "+62 812 5550 101",
      source: "website",
      stage: "new",
      temperature: "warm",
      estimatedValue: 4800,
      expectedClose: "2026-11-15",
      owner: "Ayu Lestari",
      notes: "Inbound from pricing page. Needs hardware bundle quote.",
      createdAt: "2026-10-18",
      updatedAt: "2026-10-18T09:30:00.000Z",
    },
    {
      id: "lead_seed_02",
      name: "Boutique hotel PMS enquiry",
      company: "Ubud Serenity Villas",
      contactPerson: "Made Wirawan",
      email: "made@ubudserenity.example.id",
      phone: "+62 361 555 0102",
      source: "referral",
      stage: "new",
      temperature: "cold",
      estimatedValue: 7200,
      expectedClose: "2026-12-01",
      owner: "Bima Prasetyo",
      createdAt: "2026-10-19",
      updatedAt: "2026-10-19T11:00:00.000Z",
    },
    {
      id: "lead_seed_03",
      name: "Inventory system for pharmacy chain",
      company: "Apotek Sehat Bersama",
      contactPerson: "Rina Prasetyo",
      email: "rina@apoteksehat.example.id",
      phone: "+62 21 555 0103",
      source: "ads",
      stage: "contacted",
      temperature: "warm",
      estimatedValue: 12500,
      expectedClose: "2026-11-20",
      owner: "Sari Wulandari",
      notes: "Called 19 Oct — asked for stock-taking demo.",
      createdAt: "2026-10-14",
      updatedAt: "2026-10-19T14:20:00.000Z",
    },
    {
      id: "lead_seed_04",
      name: "Retail checkout upgrade",
      company: "Bali Mart Retail",
      contactPerson: "Kadek Ari",
      email: "kadek@balimart.example.id",
      phone: "+62 361 555 0104",
      source: "walk-in",
      stage: "contacted",
      temperature: "hot",
      estimatedValue: 3900,
      expectedClose: "2026-10-30",
      owner: "Ayu Lestari",
      notes: "Walked into Denpasar store; wants go-live before November.",
      createdAt: "2026-10-16",
      updatedAt: "2026-10-20T08:15:00.000Z",
    },
    {
      id: "lead_seed_05",
      name: "ERP for food distributor",
      company: "PT Sari Pangan Distribution",
      contactPerson: "Budi Santoso",
      email: "budi@saripangan.example.id",
      phone: "+62 21 555 0105",
      source: "website",
      stage: "qualified",
      temperature: "hot",
      estimatedValue: 24000,
      expectedClose: "2026-11-10",
      owner: "Rizky Ramadhan",
      notes: "Budget approved. Pain point: manual stock counts across 2 warehouses.",
      createdAt: "2026-10-08",
      updatedAt: "2026-10-18T16:40:00.000Z",
    },
    {
      id: "lead_seed_06",
      name: "Salon booking & POS bundle",
      company: "Glow Studio Jakarta",
      contactPerson: "Sarah Lim",
      email: "sarah@glowstudio.example.com",
      phone: "+62 21 555 0106",
      source: "social-media",
      stage: "qualified",
      temperature: "warm",
      estimatedValue: 5600,
      expectedClose: "2026-11-25",
      owner: "Sari Wulandari",
      createdAt: "2026-10-11",
      updatedAt: "2026-10-17T10:10:00.000Z",
    },
    {
      id: "lead_seed_07",
      name: "Warehouse & procurement suite",
      company: "TechSource Asia",
      contactPerson: "Kevin Tan",
      email: "kevin@techsourceasia.example.com",
      phone: "+62 21 555 0107",
      source: "referral",
      stage: "proposal",
      temperature: "hot",
      estimatedValue: 31000,
      expectedClose: "2026-11-05",
      owner: "Bima Prasetyo",
      notes: "Proposal v2 sent 18 Oct with vendor & PO modules.",
      createdAt: "2026-09-29",
      updatedAt: "2026-10-18T13:00:00.000Z",
    },
    {
      id: "lead_seed_08",
      name: "Accounting migration project",
      company: "Harbour Logistics Singapore",
      contactPerson: "Linda Chen",
      email: "linda@harbourlogistics.example.com",
      phone: "+65 6555 0108",
      source: "website",
      stage: "proposal",
      temperature: "warm",
      estimatedValue: 18500,
      expectedClose: "2026-11-18",
      owner: "Ayu Lestari",
      notes: "Evaluating GL + AR/AP scope against incumbent vendor.",
      createdAt: "2026-10-02",
      updatedAt: "2026-10-16T09:45:00.000Z",
    },
    {
      id: "lead_seed_09",
      name: "Multi-branch POS & inventory",
      company: "PrintHouse Bali",
      contactPerson: "Agus Hartono",
      email: "agus@printhousebali.example.id",
      phone: "+62 361 555 0109",
      source: "referral",
      stage: "negotiation",
      temperature: "hot",
      estimatedValue: 15800,
      expectedClose: "2026-10-28",
      owner: "Rizky Ramadhan",
      notes: "Negotiating implementation timeline and training days.",
      createdAt: "2026-09-22",
      updatedAt: "2026-10-20T10:30:00.000Z",
    },
    {
      id: "lead_seed_10",
      name: "Starter ERP — flagship store",
      company: "OfficeNest",
      contactPerson: "Fajar Nugroho",
      email: "fajar@officenest.example.id",
      phone: "+62 21 555 0110",
      source: "website",
      stage: "won",
      temperature: "hot",
      estimatedValue: 9800,
      expectedClose: "2026-10-15",
      owner: "Sari Wulandari",
      notes: "Signed 12 Oct. Handed over for onboarding.",
      createdAt: "2026-09-25",
      closedAt: "2026-10-12",
      updatedAt: "2026-10-12T15:00:00.000Z",
    },
    {
      id: "lead_seed_11",
      name: "POS + stock taking bundle",
      company: "SafetyFirst Supplies",
      contactPerson: "Dewi Lestari",
      email: "dewi@safetyfirst.example.id",
      phone: "+62 21 555 0111",
      source: "ads",
      stage: "won",
      temperature: "warm",
      estimatedValue: 6400,
      expectedClose: "2026-10-20",
      owner: "Ayu Lestari",
      notes: "Closed 18 Oct after stock-taking demo.",
      createdAt: "2026-10-01",
      closedAt: "2026-10-18",
      updatedAt: "2026-10-18T17:20:00.000Z",
    },
    {
      id: "lead_seed_12",
      name: "Single-store POS trial",
      company: "QuickFix Trading",
      contactPerson: "Tommy Wijaya",
      email: "tommy@quickfixtrading.example.id",
      phone: "+62 21 555 0112",
      source: "walk-in",
      stage: "lost",
      temperature: "cold",
      estimatedValue: 2100,
      expectedClose: "2026-10-10",
      owner: "Bima Prasetyo",
      notes: "Chose a cheaper competitor for now.",
      lostReason: "Price — chose a cheaper competitor",
      createdAt: "2026-09-18",
      closedAt: "2026-10-09",
      updatedAt: "2026-10-09T12:00:00.000Z",
    },
  ]
  return { leads }
}

function normalizeLead(raw: Partial<Lead> & { id: string }): Lead | null {
  if (!raw.id) return null
  const name = String(raw.name || "").trim()
  const company = String(raw.company || "").trim()
  if (!name && !company) return null
  const stage = isLeadStage(raw.stage) ? raw.stage : "new"
  const estimatedValue = Math.max(0, roundMoney(Number(raw.estimatedValue) || 0))
  return {
    id: raw.id,
    name: name || company,
    company,
    contactPerson: String(raw.contactPerson || "").trim(),
    email: String(raw.email || "").trim(),
    phone: String(raw.phone || "").trim(),
    source: isLeadSource(raw.source) ? raw.source : "other",
    stage,
    temperature: isLeadTemperature(raw.temperature) ? raw.temperature : "warm",
    estimatedValue,
    expectedClose: String(raw.expectedClose || today()).slice(0, 10),
    owner: String(raw.owner || "").trim(),
    notes: raw.notes ? String(raw.notes).trim() || undefined : undefined,
    lostReason:
      stage === "lost" && raw.lostReason
        ? String(raw.lostReason).trim() || undefined
        : undefined,
    createdAt: String(raw.createdAt || today()).slice(0, 10),
    closedAt: raw.closedAt ? String(raw.closedAt).slice(0, 10) : undefined,
    updatedAt: String(raw.updatedAt || nowIso()),
  }
}

export function persistLeadStore(store: LeadStore) {
  localStorage.setItem(LEAD_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(LEAD_STORAGE_KEY, store)
}

export function loadLeadStore(): LeadStore {
  try {
    const raw = localStorage.getItem(LEAD_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { leads: [] }
      const seed = createSeedLeadStore()
      persistLeadStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<LeadStore>
    const leads = Array.isArray(parsed.leads)
      ? parsed.leads
          .map((row) => normalizeLead(row as Partial<Lead> & { id: string }))
          .filter((item): item is Lead => Boolean(item))
      : []
    if (leads.length === 0) {
      if (isSeedBlank()) return { leads: [] }
      const seed = createSeedLeadStore()
      persistLeadStore(seed)
      return seed
    }
    return { leads }
  } catch {
    if (isSeedBlank()) return { leads: [] }
    const seed = createSeedLeadStore()
    persistLeadStore(seed)
    return seed
  }
}

export function sortLeadsNewestFirst(leads: Lead[]): Lead[] {
  return [...leads].sort((a, b) => {
    const byCreated = b.createdAt.localeCompare(a.createdAt)
    if (byCreated !== 0) return byCreated
    return b.updatedAt.localeCompare(a.updatedAt)
  })
}

export function summarizeLeads(leads: Lead[]): LeadSummary {
  const open = leads.filter(isOpenLead)
  const won = leads.filter((item) => item.stage === "won")
  const lost = leads.filter((item) => item.stage === "lost")
  const wonThisMonth = won.filter((item) =>
    isSameMonth(item.closedAt ?? item.updatedAt),
  )
  const closedCount = won.length + lost.length
  return {
    totalCount: leads.length,
    openCount: open.length,
    openPipelineValue: roundMoney(
      open.reduce((sum, item) => sum + item.estimatedValue, 0),
    ),
    weightedValue: roundMoney(
      open.reduce((sum, item) => sum + weightedLeadValue(item), 0),
    ),
    wonThisMonthCount: wonThisMonth.length,
    wonThisMonthValue: roundMoney(
      wonThisMonth.reduce((sum, item) => sum + item.estimatedValue, 0),
    ),
    conversionRate: closedCount > 0 ? (won.length / closedCount) * 100 : 0,
    hotCount: open.filter((item) => item.temperature === "hot").length,
  }
}

export type LeadInput = {
  name: string
  company: string
  contactPerson?: string
  email?: string
  phone?: string
  source: LeadSource
  stage: LeadStage
  temperature: LeadTemperature
  estimatedValue: number
  expectedClose: string
  owner?: string
  notes?: string
  lostReason?: string
}

function validateInput(input: LeadInput): string | null {
  if (!input.name.trim()) return "Lead name is required"
  if (!input.company.trim()) return "Company is required"
  const value = Number(input.estimatedValue)
  if (!Number.isFinite(value) || value < 0)
    return "Estimated value must be 0 or greater"
  const email = (input.email || "").trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return "Enter a valid email address"
  if (input.stage === "lost" && !(input.lostReason || "").trim())
    return "Lost reason is required when marking a lead as lost"
  return null
}

function buildLeadFields(input: LeadInput, existing?: Lead) {
  const stage = input.stage
  const terminal = isTerminalStage(stage)
  return {
    name: input.name.trim(),
    company: input.company.trim(),
    contactPerson: (input.contactPerson || "").trim(),
    email: (input.email || "").trim(),
    phone: (input.phone || "").trim(),
    source: input.source,
    stage,
    temperature: input.temperature,
    estimatedValue: Math.max(0, roundMoney(Number(input.estimatedValue) || 0)),
    expectedClose: (input.expectedClose || today()).slice(0, 10),
    owner: (input.owner || "").trim(),
    notes: (input.notes || "").trim() || undefined,
    lostReason:
      stage === "lost"
        ? (input.lostReason || "").trim() || undefined
        : undefined,
    closedAt: terminal
      ? existing?.stage === stage && existing.closedAt
        ? existing.closedAt
        : today()
      : undefined,
  }
}

export function createLead(input: LeadInput): Lead | { error: string } {
  const error = validateInput(input)
  if (error) return { error }
  return {
    id: createLeadId(),
    ...buildLeadFields(input),
    createdAt: today(),
    updatedAt: nowIso(),
  }
}

export function updateLead(
  store: LeadStore,
  id: string,
  input: LeadInput,
): LeadStore | { error: string } {
  const existing = store.leads.find((item) => item.id === id)
  if (!existing) return { error: "Prospek tidak ditemukan" }
  const error = validateInput(input)
  if (error) return { error }
  return {
    leads: store.leads.map((item) =>
      item.id === id
        ? { ...item, ...buildLeadFields(input, item), updatedAt: nowIso() }
        : item,
    ),
  }
}

export function deleteLead(
  store: LeadStore,
  id: string,
): LeadStore | { error: string } {
  if (!store.leads.some((item) => item.id === id))
    return { error: "Prospek tidak ditemukan" }
  return { leads: store.leads.filter((item) => item.id !== id) }
}

export function setLeadStage(
  store: LeadStore,
  id: string,
  stage: LeadStage,
  lostReason?: string,
): LeadStore | { error: string } {
  const existing = store.leads.find((item) => item.id === id)
  if (!existing) return { error: "Prospek tidak ditemukan" }
  if (existing.stage === stage) return store
  if (stage === "lost" && !(lostReason || existing.lostReason || "").trim())
    return { error: "Alasan kalah wajib diisi saat menandai prospek kalah" }
  return {
    leads: store.leads.map((item) =>
      item.id === id
        ? {
            ...item,
            stage,
            lostReason:
              stage === "lost"
                ? (lostReason || item.lostReason || "").trim() || undefined
                : undefined,
            closedAt: isTerminalStage(stage)
              ? today()
              : undefined,
            updatedAt: nowIso(),
          }
        : item,
    ),
  }
}
