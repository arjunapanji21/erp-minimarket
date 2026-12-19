import { countedToQuantity } from "@/lib/count-quantity"
import { isSeedBlank } from "@/lib/seed-profile"
import { isKnownStockLocation } from "@/lib/stock-locations"
import {
  createSeedInventory,
  deriveInventoryStatus,
  primaryImage,
  type InventoryItem,
} from "@/lib/inventory-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  adjustmentMovementsFor,
  type MovementStore,
} from "@/lib/movement-store"
import { businessDate } from "@/lib/business-day"

/**
 * Stock Taking (Stock Opname) — frontend/localStorage only.
 *
 * Sessions snapshot the global Item Master `quantity` as `systemQty` when a
 * count line is created. Completing (posting) a session sets each counted
 * item's global quantity to its counted qty — POS and Item Master read that
 * same quantity, so they stay consistent — and books one signed
 * `adjustment` entry per variance line into the movement ledger
 * (`starter.inventory.movements`, ref = session number).
 */
export const STOCK_TAKING_STORAGE_KEY = "starter.inventory.stock-taking"
/** Soft cap baris per sesi — hindari blob sesi ≈ katalog penuh (Phase 4). */
export const STOCK_TAKING_MAX_LINES = 2_000
/** Batas baris yang dirender di panel hitung (sisanya "muat lagi"). */
export const STOCK_TAKING_UI_LINE_STEP = 80

export type StockTakingStatus = "draft" | "counting" | "completed" | "cancelled"

export type StockTakingLine = {
  id: string
  itemId: string
  sku: string
  name: string
  unit: string
  imageUrl: string
  /** Inventory quantity snapshot taken when the line was created. */
  systemQty: number
  /** Physical count. `null` = not counted yet. */
  countedQty: number | null
  /** Optional unit cost snapshot; 0 = cost not available. */
  unitCost: number
  /** Catatan hitung dari master (event hitungan); dipertahankan agar cache = baris di master. */
  notes?: string
}

export type StockTakingSession = {
  id: string
  number: string
  date: string
  locationId: string
  status: StockTakingStatus
  countedBy: string
  lines: StockTakingLine[]
  notes?: string
  createdAt: string
  updatedAt: string
  postedAt?: string
  /**
   * Soft claim so two devices do not silently overwrite the same counting
   * session. Stale after {@link STOCK_TAKING_CLAIM_STALE_MS}.
   */
  claimedBy?: string
  claimedByDeviceId?: string
  claimedAt?: string
}

/** Claim soft-lock TTL — after this, another device may take over. */
export const STOCK_TAKING_CLAIM_STALE_MS = 30 * 60 * 1000

export type StockTakingActor = {
  name: string
  deviceId?: string
}

export type StockTakingStore = {
  sessions: StockTakingSession[]
}

export type StockTakingSummary = {
  sessionsThisMonth: number
  inProgressCount: number
  completedCount: number
  /** Absolute variance units across sessions completed this month. */
  varianceUnitsThisMonth: number
  /** Absolute variance value across sessions completed this month. */
  varianceValueThisMonth: number
}

export type SessionTotals = {
  totalLines: number
  countedLines: number
  varianceLines: number
  /** Signed sum of (counted − system). */
  netVariance: number
  /** Sum of absolute variances — magnitude of the discrepancy. */
  absVariance: number
  /** Signed sum of variance × unit cost (lines without cost contribute 0). */
  netVarianceValue: number
  absVarianceValue: number
  hasCost: boolean
}

export const STOCK_TAKING_STATUSES: {
  label: string
  value: StockTakingStatus
}[] = [
  { label: "Draft", value: "draft" },
  { label: "Sedang dihitung", value: "counting" },
  { label: "Selesai", value: "completed" },
  { label: "Dibatalkan", value: "cancelled" },
]

export function stockTakingStatusLabel(status: StockTakingStatus): string {
  return STOCK_TAKING_STATUSES.find((s) => s.value === status)?.label ?? status
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function createId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function isStatus(v: unknown): v is StockTakingStatus {
  return v === "draft" || v === "counting" || v === "completed" || v === "cancelled"
}

function isSameMonth(dateStr: string, reference = new Date()): boolean {
  const d = new Date(`${dateStr.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return false
  return d.getFullYear() === reference.getFullYear() && d.getMonth() === reference.getMonth()
}

export function nextStockTakingNumber(sessions: StockTakingSession[]): string {
  let max = 1000
  for (const s of sessions) {
    const m = /^ST-(\d+)$/i.exec(s.number.trim())
    if (!m) continue
    const n = Number(m[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return `ST-${max + 1}`
}

export function lineVariance(line: StockTakingLine): number {
  return line.countedQty === null ? 0 : line.countedQty - line.systemQty
}

export function lineVarianceValue(line: StockTakingLine): number {
  return lineVariance(line) * Math.max(0, line.unitCost)
}

export function sessionTotals(session: Pick<StockTakingSession, "lines">): SessionTotals {
  let countedLines = 0
  let varianceLines = 0
  let netVariance = 0
  let absVariance = 0
  let netVarianceValue = 0
  let absVarianceValue = 0
  let hasCost = false
  for (const line of session.lines) {
    if (line.countedQty !== null) countedLines += 1
    const variance = lineVariance(line)
    if (line.countedQty !== null && variance !== 0) varianceLines += 1
    netVariance += variance
    absVariance += Math.abs(variance)
    const value = variance * Math.max(0, line.unitCost)
    netVarianceValue += value
    absVarianceValue += Math.abs(value)
    if (line.unitCost > 0) hasCost = true
  }
  return {
    totalLines: session.lines.length,
    countedLines,
    varianceLines,
    netVariance,
    absVariance,
    netVarianceValue,
    absVarianceValue,
    hasCost,
  }
}

export function summarizeStockTaking(sessions: StockTakingSession[]): StockTakingSummary {
  let varianceUnitsThisMonth = 0
  let varianceValueThisMonth = 0
  for (const s of sessions) {
    if (s.status !== "completed") continue
    if (!isSameMonth(s.postedAt ?? s.date)) continue
    const totals = sessionTotals(s)
    varianceUnitsThisMonth += totals.absVariance
    varianceValueThisMonth += totals.absVarianceValue
  }
  return {
    sessionsThisMonth: sessions.filter((s) => s.status !== "cancelled" && isSameMonth(s.date)).length,
    inProgressCount: sessions.filter((s) => s.status === "counting").length,
    completedCount: sessions.filter((s) => s.status === "completed").length,
    varianceUnitsThisMonth,
    varianceValueThisMonth,
  }
}

/** Snapshot count lines for every active inventory item (system qty = current quantity). */
export function linesFromInventory(
  items: InventoryItem[],
  excludeItemIds: Set<string> = new Set(),
): StockTakingLine[] {
  return items
    .filter((item) => item.status !== "archived" && !excludeItemIds.has(item.id))
    .map((item) => lineFromInventoryItem(item))
}

export function lineFromInventoryItem(item: InventoryItem): StockTakingLine {
  return {
    id: createId("stl"),
    itemId: item.id,
    sku: item.sku,
    name: item.name,
    unit: item.unit,
    // Phase 4: jangan embed URL gambar di setiap baris sesi (blob membengkak).
    imageUrl: "",
    systemQty: item.quantity,
    countedQty: null,
    unitCost: 0,
  }
}

export function createSeedStockTakingStore(): StockTakingStore  {
  if (isSeedBlank()) return { sessions: [] }
  const items = createSeedInventory()
  const bySku = (sku: string) => items.find((i) => i.sku === sku)!
  const line = (
    id: string,
    sku: string,
    systemQty: number,
    countedQty: number | null,
    unitCost: number,
  ): StockTakingLine => {
    const item = bySku(sku)
    return {
      id,
      itemId: item.id,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      imageUrl: primaryImage(item),
      systemQty,
      countedQty,
      unitCost,
    }
  }

  const sessions: StockTakingSession[] = [
    {
      // Posted: inventory seed quantities already reflect these counts, and
      // matching `adjustment` entries are seeded in the movement ledger.
      id: "st_seed_01",
      number: "ST-1001",
      date: "2026-10-12",
      locationId: "warehouse",
      status: "completed",
      countedBy: "Warehouse Admin",
      notes: "Monthly warehouse opname — posted to inventory.",
      lines: [
        line("stl_s01a", "BEV-ESP-1KG", 50, 48, 18),
        line("stl_s01b", "FOOD-CRS-01", 34, 36, 1.2),
        line("stl_s01c", "SUP-CUP-12", 325, 320, 4),
        line("stl_s01d", "SUP-LID-12", 18, 18, 3),
      ],
      createdAt: "2026-10-12T08:00:00.000Z",
      updatedAt: "2026-10-12T16:00:00.000Z",
      postedAt: "2026-10-12T16:00:00.000Z",
    },
    {
      id: "st_seed_02",
      number: "ST-1002",
      date: "2026-10-18",
      locationId: "main",
      status: "counting",
      countedBy: "Main Outlet Lead",
      notes: "Weekly cycle count — drinks and merch.",
      lines: [
        line("stl_s02a", "BEV-OAT-1L", 8, 7, 2.5),
        line("stl_s02b", "MRCH-MUG-01", 22, 22, 12),
        line("stl_s02c", "MRCH-TOTE-01", 5, null, 8),
        line("stl_s02d", "SUP-LID-12", 18, 20, 3),
      ],
      createdAt: "2026-10-18T09:00:00.000Z",
      updatedAt: "2026-10-18T15:30:00.000Z",
    },
    {
      id: "st_seed_03",
      number: "ST-1003",
      date: "2026-10-20",
      locationId: "downtown",
      status: "draft",
      countedBy: "Downtown Lead",
      notes: "Equipment check planned for this week.",
      lines: [
        line("stl_s03a", "FOOD-BGL-01", 0, null, 1.5),
        line("stl_s03b", "EQ-GRD-BURR", 2, null, 45),
        line("stl_s03c", "EQ-WTR-FLT", 1, null, 28),
      ],
      createdAt: "2026-10-20T08:30:00.000Z",
      updatedAt: "2026-10-20T08:30:00.000Z",
    },
  ]

  return { sessions }
}

function normalizeLine(raw: Partial<StockTakingLine> & { id?: string }): StockTakingLine | null {
  const sku = String(raw.sku || "").trim()
  const name = String(raw.name || "").trim()
  if (!sku || !name) return null
  const countedRaw = raw.countedQty
  return {
    id: raw.id ? String(raw.id) : createId("stl"),
    itemId: String(raw.itemId || ""),
    sku,
    name,
    unit: String(raw.unit || "pcs").trim() || "pcs",
    imageUrl: String(raw.imageUrl || ""),
    // Book stock may be negative (sold before receiving); keep it so variance = counted − book (#253 A7).
    systemQty: Number(raw.systemQty) || 0,
    countedQty:
      countedRaw === null || countedRaw === undefined || countedRaw === ("" as unknown)
        ? null
        : Math.max(0, Number(countedRaw) || 0),
    unitCost: Math.max(0, Number(raw.unitCost) || 0),
    ...(raw.notes ? { notes: String(raw.notes) } : {}),
  }
}

function normalizeSession(
  raw: Partial<StockTakingSession> & { id: string },
): StockTakingSession | null {
  if (!raw.id || !raw.number) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((l) => normalizeLine(l as Partial<StockTakingLine> & { id?: string }))
        .filter((l): l is StockTakingLine => Boolean(l))
    : []
  return {
    id: raw.id,
    number: String(raw.number).trim(),
    date: String(raw.date || today()).slice(0, 10),
    locationId: String(raw.locationId || "warehouse"),
    status: isStatus(raw.status) ? raw.status : "draft",
    countedBy: String(raw.countedBy || "-"),
    lines,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || nowIso()),
    postedAt: raw.postedAt ? String(raw.postedAt) : undefined,
    claimedBy: raw.claimedBy ? String(raw.claimedBy).trim() : undefined,
    claimedByDeviceId: raw.claimedByDeviceId
      ? String(raw.claimedByDeviceId).trim()
      : undefined,
    claimedAt: raw.claimedAt ? String(raw.claimedAt) : undefined,
  }
}

function sameActor(
  session: StockTakingSession,
  actor: StockTakingActor,
): boolean {
  if (actor.deviceId && session.claimedByDeviceId) {
    return session.claimedByDeviceId === actor.deviceId
  }
  const name = actor.name.trim().toLowerCase()
  return Boolean(name) && (session.claimedBy ?? "").trim().toLowerCase() === name
}

/** True when another device still holds an unexpired claim. */
export function isStockTakingClaimHeldByOther(
  session: StockTakingSession,
  actor: StockTakingActor,
  nowMs: number = Date.now(),
): boolean {
  if (!session.claimedBy || !session.claimedAt) return false
  const claimedAt = Date.parse(session.claimedAt)
  if (!Number.isFinite(claimedAt)) return false
  if (nowMs - claimedAt > STOCK_TAKING_CLAIM_STALE_MS) return false
  return !sameActor(session, actor)
}

/**
 * Soft-claim a draft/counting session for field counting.
 * Returns `{ error }` when another device still holds the claim (unless `force`).
 */
export function claimStockTakingSession(
  store: StockTakingStore,
  id: string,
  actor: StockTakingActor,
  opts?: { force?: boolean },
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (!canEditSession(existing.status)) {
    return { error: "Sesi ini tidak bisa diklaim untuk dihitung" }
  }
  const name = actor.name.trim() || "-"
  if (
    !opts?.force &&
    isStockTakingClaimHeldByOther(existing, actor)
  ) {
    const who = existing.claimedBy || "petugas lain"
    return {
      error: `Sesi sedang dihitung oleh ${who}. Ambil alih hanya jika perangkat itu sudah tidak aktif.`,
    }
  }
  if (
    sameActor(existing, actor) &&
    existing.claimedBy &&
    existing.claimedAt &&
    Date.now() - Date.parse(existing.claimedAt) < STOCK_TAKING_CLAIM_STALE_MS
  ) {
    // Refresh claim timestamp without bumping updatedAt (avoids false conflicts).
    return {
      sessions: store.sessions.map((s) =>
        s.id === id
          ? {
              ...s,
              claimedBy: name,
              claimedByDeviceId: actor.deviceId || s.claimedByDeviceId,
              claimedAt: nowIso(),
            }
          : s,
      ),
    }
  }
  return {
    sessions: store.sessions.map((s) =>
      s.id === id
        ? {
            ...s,
            claimedBy: name,
            claimedByDeviceId: actor.deviceId || undefined,
            claimedAt: nowIso(),
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

/** Release claim when closing the counting sheet (same actor only). */
export function releaseStockTakingClaim(
  store: StockTakingStore,
  id: string,
  actor: StockTakingActor,
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (!existing.claimedBy) return store
  if (!sameActor(existing, actor)) {
    return { error: "Klaim dipegang petugas lain" }
  }
  return {
    sessions: store.sessions.map((s) =>
      s.id === id
        ? {
            ...s,
            claimedBy: undefined,
            claimedByDeviceId: undefined,
            claimedAt: undefined,
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

/**
 * Guard before count mutations: claim ownership + optional optimistic
 * concurrency via `expectedUpdatedAt`.
 */
export function assertStockTakingWritable(
  session: StockTakingSession,
  actor: StockTakingActor,
  expectedUpdatedAt?: string,
): string | null {
  if (!canEditSession(session.status)) {
    return "Sesi ini tidak bisa diubah"
  }
  if (isStockTakingClaimHeldByOther(session, actor)) {
    return `Sesi sedang dihitung oleh ${session.claimedBy || "petugas lain"} — muat ulang atau ambil alih klaim`
  }
  if (
    expectedUpdatedAt &&
    session.updatedAt &&
    expectedUpdatedAt !== session.updatedAt
  ) {
    return "Sesi berubah di perangkat lain — muat ulang sebelum lanjut menghitung"
  }
  return null
}

export function persistStockTakingStore(
  store: StockTakingStore,
  dirty?: { upsertIds?: string[]; deletedIds?: string[] },
): boolean {
  try {
    localStorage.setItem(STOCK_TAKING_STORAGE_KEY, JSON.stringify(store))
    syncStorageKeyToNest(STOCK_TAKING_STORAGE_KEY, store, dirty)
  } catch {
    return false
  }
  return true
}

export function loadStockTakingStore(): StockTakingStore {
  try {
    const raw = localStorage.getItem(STOCK_TAKING_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { sessions: [] }
      const seed = createSeedStockTakingStore()
      persistStockTakingStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<StockTakingStore>
    const sessions = Array.isArray(parsed.sessions)
      ? parsed.sessions
          .map((r) => normalizeSession(r as Partial<StockTakingSession> & { id: string }))
          .filter((s): s is StockTakingSession => Boolean(s))
      : []
    if (sessions.length === 0) {
      if (isSeedBlank()) return { sessions: [] }
      const seed = createSeedStockTakingStore()
      persistStockTakingStore(seed)
      return seed
    }
    return { sessions }
  } catch {
    if (isSeedBlank()) return { sessions: [] }
    const seed = createSeedStockTakingStore()
    persistStockTakingStore(seed)
    return seed
  }
}

export function sortSessionsNewestFirst(sessions: StockTakingSession[]): StockTakingSession[] {
  return [...sessions].sort(
    (a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number),
  )
}

export type StockTakingInput = {
  number: string
  date: string
  locationId: string
  countedBy: string
  notes?: string
  lines: Array<{
    id?: string
    itemId: string
    sku: string
    name: string
    unit: string
    imageUrl?: string
    systemQty: number
    countedQty: number | null
    unitCost: number
  }>
}

function validateInput(
  store: StockTakingStore,
  input: StockTakingInput,
  excludeId?: string,
): string | null {
  if (!input.number.trim()) return "Session number is required"
  if (
    store.sessions.some(
      (s) => s.id !== excludeId && s.number.trim().toLowerCase() === input.number.trim().toLowerCase(),
    )
  )
    return "Session number already exists"
  if (!isKnownStockLocation(input.locationId)) return "Pilih lokasi"
  // Draft/counting boleh kosong (pola SO: buat sesi dulu, scan barang saat hitung).
  const seen = new Set<string>()
  for (const line of input.lines) {
    if (!line.sku.trim() || !line.name.trim()) return "Each line needs an inventory item"
    const key = line.itemId || line.sku.toUpperCase()
    if (seen.has(key)) return `Item "${line.name || line.sku}" is already in this session`
    seen.add(key)
    if (!Number.isFinite(line.systemQty))
      return `System qty for "${line.name}" is not a number`
    if (line.countedQty !== null && (!Number.isFinite(line.countedQty) || line.countedQty < 0))
      return `Counted qty for "${line.name}" cannot be negative`
    if (!Number.isFinite(line.unitCost) || line.unitCost < 0)
      return `Unit cost for "${line.name}" cannot be negative`
  }
  return null
}

function toLines(input: StockTakingInput): StockTakingLine[] {
  return input.lines.map((l) => ({
    id: l.id ? String(l.id) : createId("stl"),
    itemId: l.itemId,
    sku: l.sku.trim(),
    name: l.name.trim(),
    unit: l.unit.trim() || "pcs",
    imageUrl: l.imageUrl ?? "",
    systemQty: Number.isFinite(l.systemQty) ? l.systemQty : 0,
    countedQty: l.countedQty === null ? null : Math.max(0, l.countedQty),
    unitCost: Math.max(0, l.unitCost),
  }))
}

export function createStockTakingSession(
  store: StockTakingStore,
  input: StockTakingInput,
): StockTakingStore | { error: string } {
  const error = validateInput(store, input)
  if (error) return { error }
  const session: StockTakingSession = {
    id: createId("st"),
    number: input.number.trim(),
    date: (input.date || today()).slice(0, 10),
    locationId: input.locationId,
    status: "draft",
    countedBy: input.countedBy.trim() || "-",
    lines: toLines(input),
    notes: input.notes?.trim() || undefined,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  return { sessions: [session, ...store.sessions] }
}

export function updateStockTakingSession(
  store: StockTakingStore,
  id: string,
  input: StockTakingInput,
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (!canEditSession(existing.status))
    return { error: "Hanya sesi draf atau sedang dihitung yang bisa diubah" }
  const error = validateInput(store, input, id)
  if (error) return { error }
  return {
    sessions: store.sessions.map((s) =>
      s.id === id
        ? {
            ...s,
            number: input.number.trim(),
            date: (input.date || today()).slice(0, 10),
            locationId: input.locationId,
            countedBy: input.countedBy.trim() || s.countedBy,
            lines: toLines(input),
            notes: input.notes?.trim() || undefined,
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

export function deleteStockTakingSession(
  store: StockTakingStore,
  id: string,
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (!canDeleteSession(existing.status))
    return { error: `Sesi berstatus ${stockTakingStatusLabel(existing.status)} tidak bisa dihapus` }
  return { sessions: store.sessions.filter((s) => s.id !== id) }
}

/** draft → counting. Boleh tanpa baris (pola SO: scan/tambah saat menghitung). */
export function startCountingSession(
  store: StockTakingStore,
  id: string,
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (existing.status !== "draft") return { error: "Hanya sesi draf yang bisa mulai dihitung" }
  return {
    sessions: store.sessions.map((s) =>
      s.id === id ? { ...s, status: "counting" as const, updatedAt: nowIso() } : s,
    ),
  }
}

/** Buat sesi kosong lalu langsung status counting (alur SO: Mulai → hitung). */
export function createAndStartStockTakingSession(
  store: StockTakingStore,
  input: Omit<StockTakingInput, "lines"> & { lines?: StockTakingInput["lines"] },
): StockTakingStore | { error: string } {
  const created = createStockTakingSession(store, {
    ...input,
    lines: input.lines ?? [],
  })
  if ("error" in created) return created
  const session = created.sessions[0]
  if (!session) return { error: "Gagal membuat sesi" }
  return startCountingSession(created, session.id)
}

/**
 * Upsert baris hitung (pola SO: scan → input qty fisik).
 * Jalur hitung di halaman TIDAK memakai fungsi ini lagi: hitungan dikirim sebagai event lewat
 * `stock-count-queue.ts` (tidak menulis/mengirim seluruh sesi). Dipertahankan untuk tes & alat lain.
 * Jika item sudah ada: timpa countedQty (atau akumulasi bila `accumulate`).
 */
export function upsertStockTakingCount(
  store: StockTakingStore,
  sessionId: string,
  input: {
    item: InventoryItem
    countedQty: number
    notes?: string
    accumulate?: boolean
    unitCost?: number
    actor?: StockTakingActor
    expectedUpdatedAt?: string
  },
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === sessionId)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (input.actor) {
    const blocked = assertStockTakingWritable(
      existing,
      input.actor,
      input.expectedUpdatedAt,
    )
    if (blocked) return { error: blocked }
  } else if (!canEditSession(existing.status)) {
    return { error: "Sesi ini tidak bisa diubah" }
  }
  const qty = Math.max(0, Number(input.countedQty) || 0)
  const found = existing.lines.find((l) => l.itemId === input.item.id)
  let lines: StockTakingLine[]
  if (found) {
    const nextCounted = input.accumulate
      ? Math.max(0, (found.countedQty ?? 0) + qty)
      : qty
    lines = existing.lines.map((l) =>
      l.id === found.id
        ? {
            ...l,
            countedQty: nextCounted,
            systemQty: input.item.quantity,
            unitCost: input.unitCost ?? l.unitCost,
          }
        : l,
    )
  } else {
    if (existing.lines.length >= STOCK_TAKING_MAX_LINES) {
      return {
        error: `Maksimal ${STOCK_TAKING_MAX_LINES.toLocaleString("id-ID")} baris per sesi — buat sesi baru untuk lokasi/area lain`,
      }
    }
    const line = lineFromInventoryItem(input.item)
    line.countedQty = qty
    if (input.unitCost != null) line.unitCost = Math.max(0, input.unitCost)
    lines = [line, ...existing.lines]
  }
  return {
    sessions: store.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            status: s.status === "draft" ? ("counting" as const) : s.status,
            lines,
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

export function removeStockTakingLine(
  store: StockTakingStore,
  sessionId: string,
  lineId: string,
  opts?: { actor?: StockTakingActor; expectedUpdatedAt?: string },
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === sessionId)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (opts?.actor) {
    const blocked = assertStockTakingWritable(
      existing,
      opts.actor,
      opts.expectedUpdatedAt,
    )
    if (blocked) return { error: blocked }
  } else if (!canEditSession(existing.status)) {
    return { error: "Sesi ini tidak bisa diubah" }
  }
  return {
    sessions: store.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            lines: s.lines.filter((l) => l.id !== lineId),
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

export function updateStockTakingLineCount(
  store: StockTakingStore,
  sessionId: string,
  lineId: string,
  countedQty: number,
  opts?: { actor?: StockTakingActor; expectedUpdatedAt?: string },
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === sessionId)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (opts?.actor) {
    const blocked = assertStockTakingWritable(
      existing,
      opts.actor,
      opts.expectedUpdatedAt,
    )
    if (blocked) return { error: blocked }
  } else if (!canEditSession(existing.status)) {
    return { error: "Sesi ini tidak bisa diubah" }
  }
  if (!existing.lines.some((l) => l.id === lineId)) {
    return { error: "Baris tidak ditemukan" }
  }
  const qty = Math.max(0, Number(countedQty) || 0)
  return {
    sessions: store.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            lines: s.lines.map((l) =>
              l.id === lineId ? { ...l, countedQty: qty } : l,
            ),
            updatedAt: nowIso(),
          }
        : s,
    ),
  }
}

/** Statistik ringkas pola SO (lebih/kurang/nilai). */
export function stockOpnameStatistics(session: Pick<StockTakingSession, "lines">): {
  totalItems: number
  itemsWithVariance: number
  positiveVariance: number
  negativeVariance: number
  positiveVarianceValue: number
  negativeVarianceValue: number
  netVarianceValue: number
} {
  let itemsWithVariance = 0
  let positiveVariance = 0
  let negativeVariance = 0
  let positiveVarianceValue = 0
  let negativeVarianceValue = 0
  for (const line of session.lines) {
    if (line.countedQty === null) continue
    const v = lineVariance(line)
    if (v === 0) continue
    itemsWithVariance += 1
    const value = Math.abs(v) * Math.max(0, line.unitCost)
    if (v > 0) {
      positiveVariance += 1
      positiveVarianceValue += value
    } else {
      negativeVariance += 1
      negativeVarianceValue += value
    }
  }
  return {
    totalItems: session.lines.filter((l) => l.countedQty !== null).length,
    itemsWithVariance,
    positiveVariance,
    negativeVariance,
    positiveVarianceValue,
    negativeVarianceValue,
    netVarianceValue: positiveVarianceValue - negativeVarianceValue,
  }
}

export function cancelStockTakingSession(
  store: StockTakingStore,
  id: string,
): StockTakingStore | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (!canCancelSession(existing.status))
    return {
      error: `Sesi berstatus ${stockTakingStatusLabel(existing.status).toLowerCase()} tidak bisa dibatalkan`,
    }
  return {
    sessions: store.sessions.map((s) =>
      s.id === id ? { ...s, status: "cancelled" as const, updatedAt: nowIso() } : s,
    ),
  }
}

export type PostStockTakingResult = {
  stockTaking: StockTakingStore
  inventory: InventoryItem[]
  movements: MovementStore
  session: StockTakingSession
}

/**
 * counting → completed. Applies the count to global inventory (each counted
 * item's quantity becomes its counted qty) and books signed `adjustment`
 * ledger entries for variance lines. Completed sessions are guarded by
 * status, so posting can never be applied twice.
 */
export function completeStockTakingSession(
  store: StockTakingStore,
  id: string,
  inventory: InventoryItem[],
  movementStore: MovementStore,
): PostStockTakingResult | { error: string } {
  const existing = store.sessions.find((s) => s.id === id)
  if (!existing) return { error: "Sesi tidak ditemukan" }
  if (existing.status === "completed") return { error: "Sesi ini sudah selesai" }
  if (existing.status !== "counting")
    return { error: "Mulai hitung sebelum menyelesaikan sesi ini" }
  if (existing.lines.length === 0) return { error: "Tambahkan minimal satu baris hitung sebelum menyelesaikan" }
  const uncounted = existing.lines.filter((l) => l.countedQty === null)
  if (uncounted.length > 0)
    return {
      error: `${uncounted.length} baris belum dihitung — isi qty hitung di setiap baris`,
    }

  const completed: StockTakingSession = {
    ...existing,
    status: "completed",
    updatedAt: nowIso(),
    postedAt: nowIso(),
  }

  const countedById = new Map(existing.lines.map((l) => [l.itemId, l]))
  const nextInventory = inventory.map((item) => {
    const line = countedById.get(item.id)
    if (!line || line.countedQty === null) return item
    const quantity = countedToQuantity(line.countedQty)
    return {
      ...item,
      quantity,
      status: deriveInventoryStatus(
        quantity,
        item.lowStockThreshold,
        item.status === "archived" ? "archived" : undefined,
      ),
      updatedAt: today(),
    }
  })

  const adjustments = adjustmentMovementsFor({
    date: today(),
    locationId: existing.locationId,
    refNumber: existing.number,
    refId: existing.id,
    notes: "Stock taking adjustment",
    lines: existing.lines.map((l) => ({
      itemId: l.itemId,
      sku: l.sku,
      name: l.name,
      unit: l.unit,
      quantity: lineVariance(l),
    })),
  })

  return {
    stockTaking: {
      sessions: store.sessions.map((s) => (s.id === id ? completed : s)),
    },
    inventory: nextInventory,
    movements: {
      ...movementStore,
      movements: [...adjustments, ...movementStore.movements],
    },
    session: completed,
  }
}

export function canEditSession(s: StockTakingStatus) {
  return s === "draft" || s === "counting"
}
export function canStartCounting(s: StockTakingStatus) {
  return s === "draft"
}
export function canCompleteSession(s: StockTakingStatus) {
  return s === "counting"
}
export function canCancelSession(s: StockTakingStatus) {
  return s === "draft" || s === "counting"
}
export function canDeleteSession(s: StockTakingStatus) {
  return s === "draft" || s === "cancelled"
}
