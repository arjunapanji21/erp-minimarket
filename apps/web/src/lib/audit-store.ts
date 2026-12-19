import { resolveCurrentRole } from "@/lib/access-control"
import { formatTanggal, formatWaktuRelatif } from "@/lib/format-date"
import { getSession } from "@/lib/auth"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { resolveClientKind } from "@/lib/runtime-mode"
import {
  isWithinPeriod,
  monthToDateRange,
  type PeriodRange,
} from "@/lib/period-range"
import { isSeedBlank } from "@/lib/seed-profile"

/**
 * Audit Logs — lokal + dual-write Nest (`audit_logs`).
 *
 * Storage: `starter.settings.audit-logs`. Newest-first, capped at
 * `AUDIT_RETENTION_LIMIT` (500). Tanpa seed demo (seedProfile blank = kosong).
 *
 *   import { recordAudit } from "@/lib/audit-store"
 *   recordAudit({
 *     action: "create",
 *     module: "Inventory & Warehouse",
 *     entity: "Item Master SKU-1001",
 *     details: "Created item from master form.",
 *   })
 *
 * Jangan catat password, token, atau payload lisensi penuh.
 */

export const AUDIT_LOG_KEY = "starter.settings.audit-logs"
export const AUDIT_LOG_UPDATED_EVENT = "audit-log-updated"
export const AUDIT_RETENTION_LIMIT = 500
const DAY_MS = 86_400_000

/** Resolve app timezone (default Asia/Jakarta). */
function appTimeZone(): string {
  try {
    const raw = localStorage.getItem("starter.app-settings")
    if (!raw) return "Asia/Jakarta"
    const parsed = JSON.parse(raw) as { timezone?: string }
    return parsed.timezone?.trim() || "Asia/Jakarta"
  } catch {
    return "Asia/Jakarta"
  }
}

/** Start of calendar day in app timezone (ms since epoch). */
function startOfToday(now: Date = new Date()): number {
  const timeZone = appTimeZone()
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
  const parts = Object.fromEntries(
    dtf
      .formatToParts(now)
      .filter((p) => p.type !== "literal")
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  const diff = now.getTime() - asUtc
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) + diff
}

export type AuditAction =
  | "create"
  | "update"
  | "delete"
  | "approve"
  | "reject"
  | "login"
  | "logout"
  | "export"
  | "print"
  | "activate"
  | "status-change"
  | "settings-change"
  | "gr-reverse"
  | "gr-reverse-repair"
  | "gr-revise"

export type AuditActor = {
  username: string
  name: string
  role?: string
}

export type AuditEntry = {
  id: string
  /** ISO timestamp. */
  at: string
  actor: AuditActor
  action: AuditAction
  /** ERP module label (e.g. "Inventory & Warehouse") or "Settings" / "Auth". */
  module: string
  /** "<Entity type> <label>", e.g. "Purchase Order PO-1001". */
  entity: string
  /** One short human-readable sentence. */
  details: string
  metadata?: Record<string, unknown>
}

export type RecordAuditInput = {
  action: AuditAction
  module: string
  entity: string
  details: string
  actor?: AuditActor
  at?: string
  metadata?: Record<string, unknown>
}

export const FALLBACK_ACTOR: AuditActor = {
  name: "System",
  username: "system",
}

/**
 * Siapa yang sedang bertindak: sesi auth + lookup starter.team.
 */
export function getCurrentActor(): AuditActor {
  try {
    const session = getSession()
    if (!session?.email) return { ...FALLBACK_ACTOR }
    const email = session.email.trim().toLowerCase()
    const username = email.split("@")[0] || FALLBACK_ACTOR.username
    let name = session.name || FALLBACK_ACTOR.name
    let memberUsername: string | undefined
    try {
      const raw = localStorage.getItem("starter.team")
      const team = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : []
      const member = Array.isArray(team)
        ? team.find(
            (m) =>
              typeof m?.email === "string" && m.email.toLowerCase() === email,
          )
        : undefined
      if (member) {
        if (typeof member.name === "string" && member.name) name = member.name
        if (typeof member.username === "string" && member.username) {
          memberUsername = member.username
        }
      }
    } catch {
      /* team unreadable */
    }
    return {
      username: memberUsername || username,
      name,
      role: resolveCurrentRole(session) ?? undefined,
    }
  } catch {
    return { ...FALLBACK_ACTOR }
  }
}

export function normalizeEntry(raw: unknown): AuditEntry | null {
  if (!raw || typeof raw !== "object") return null
  const e = raw as Partial<AuditEntry>
  if (typeof e.id !== "string" || typeof e.at !== "string") return null
  const actor = (e.actor ?? {}) as Partial<AuditActor>
  return {
    id: e.id,
    at: e.at,
    actor: {
      username:
        typeof actor.username === "string" && actor.username
          ? actor.username
          : FALLBACK_ACTOR.username,
      name:
        typeof actor.name === "string" && actor.name
          ? actor.name
          : FALLBACK_ACTOR.name,
      role: typeof actor.role === "string" ? actor.role : undefined,
    },
    action: (typeof e.action === "string" && e.action
      ? e.action
      : "update") as AuditAction,
    module: typeof e.module === "string" && e.module ? e.module : "Settings",
    entity: typeof e.entity === "string" ? e.entity : "—",
    details: typeof e.details === "string" ? e.details : "",
    metadata:
      e.metadata && typeof e.metadata === "object" && !Array.isArray(e.metadata)
        ? (e.metadata as Record<string, unknown>)
        : undefined,
  }
}

/** Event dari seed demo lama — dibuang saat load (seedProfile blank). */
function isDemoSeedEntry(entry: AuditEntry): boolean {
  if (entry.id.startsWith("seed-audit-")) return true
  if (entry.metadata?.source === "seed") return true
  return false
}

function persistEntries(entries: AuditEntry[]): AuditEntry[] {
  const capped = [...entries]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, AUDIT_RETENTION_LIMIT)
  try {
    localStorage.setItem(AUDIT_LOG_KEY, JSON.stringify(capped))
    syncStorageKeyToNest(AUDIT_LOG_KEY, capped)
  } catch {
    /* storage full / unavailable */
  }
  return capped
}

function emitAuditUpdated() {
  try {
    window.dispatchEvent(new Event(AUDIT_LOG_UPDATED_EVENT))
  } catch {
    /* non-browser */
  }
}

/**
 * Audit log di master bersifat append-only (tidak bisa dihapus dari perangkat).
 * "Hapus"/"Kosongkan" di perangkat = sembunyikan dari tampilan perangkat ini;
 * tetap tersembunyi setelah hydrate ulang dari master. Tidak disinkron.
 */
const AUDIT_HIDDEN_KEY = "starter.settings.audit-logs.hidden"
const AUDIT_HIDDEN_ID_LIMIT = 5000
type AuditHidden = { before?: string; ids?: string[] }

function loadHidden(): AuditHidden {
  try {
    const raw = localStorage.getItem(AUDIT_HIDDEN_KEY)
    const parsed = raw ? (JSON.parse(raw) as AuditHidden) : {}
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function saveHidden(next: AuditHidden): void {
  try {
    localStorage.setItem(AUDIT_HIDDEN_KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
}

/** Buang entri yang disembunyikan di perangkat ini (juga untuk halaman dari master). */
export function withoutHiddenAuditEntries<T extends { id: string; at: string }>(entries: T[]): T[] {
  const hidden = loadHidden()
  const ids = new Set(hidden.ids ?? [])
  const before = hidden.before ?? ""
  if (!before && ids.size === 0) return entries
  return entries.filter((e) => !ids.has(e.id) && !(before && e.at < before))
}

/** Semua entri, newest first. Tanpa seed demo. */
export function loadEntries(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_LOG_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const entries = parsed
      .map(normalizeEntry)
      .filter((e): e is AuditEntry => e !== null)
    const cleaned = isSeedBlank()
      ? entries.filter((e) => !isDemoSeedEntry(e))
      : entries
    if (cleaned.length !== entries.length) {
      return persistEntries(cleaned)
    }
    return withoutHiddenAuditEntries([...cleaned]).sort((a, b) => b.at.localeCompare(a.at))
  } catch {
    return []
  }
}

function newEntryId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return `audit-${crypto.randomUUID()}`
    }
  } catch {
    /* fall through */
  }
  return `audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/**
 * Append satu event (newest-first, capped 500) dan notifikasi listener.
 */
function identityMetadata(): Record<string, unknown> {
  const meta: Record<string, unknown> = { clientKind: resolveClientKind() }
  try {
    const register = localStorage.getItem("starter.pos.register-code")
    if (register) meta.registerCode = register
    const deviceId = localStorage.getItem("starter.lan.device-id")
    if (deviceId) meta.deviceId = deviceId
  } catch {
    /* ignore */
  }
  return meta
}

export function recordAudit(input: RecordAuditInput): AuditEntry {
  const entry: AuditEntry = {
    id: newEntryId(),
    at: input.at ?? new Date().toISOString(),
    actor: input.actor ?? getCurrentActor(),
    action: input.action,
    module: input.module,
    entity: input.entity,
    details: input.details,
    metadata: { ...identityMetadata(), ...input.metadata },
  }
  // Hindari rekursi bila loadEntries membersihkan seed dan menulis ulang.
  const existing = readRawEntries()
  persistEntries([entry, ...existing])
  emitAuditUpdated()
  return entry
}

function readRawEntries(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_LOG_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .map(normalizeEntry)
      .filter((e): e is AuditEntry => e !== null)
      .filter((e) => !(isSeedBlank() && isDemoSeedEntry(e)))
  } catch {
    return []
  }
}

/** Hapus entri terpilih. Mengembalikan sisa log. */
export function deleteEntries(ids: string[]): AuditEntry[] {
  const idSet = new Set(ids.filter(Boolean))
  if (idSet.size === 0) return loadEntries()
  const hidden = loadHidden()
  saveHidden({ ...hidden, ids: [...idSet, ...(hidden.ids ?? [])].slice(0, AUDIT_HIDDEN_ID_LIMIT) })
  const remaining = readRawEntries().filter((e) => !idSet.has(e.id))
  const next = persistEntries(remaining)
  emitAuditUpdated()
  // Catat penghapusan setelah persist agar tidak ikut terhapus.
  if (idSet.size > 0) {
    const metaEntry: AuditEntry = {
      id: newEntryId(),
      at: new Date().toISOString(),
      actor: getCurrentActor(),
      action: "delete",
      module: "Settings",
      entity: "Audit Log",
      details:
        idSet.size === 1
          ? "Hid 1 audit event on this device (master keeps the full log)."
          : `Hid ${idSet.size} audit events on this device (master keeps the full log).`,
      metadata: { deletedIds: [...idSet].slice(0, 50), count: idSet.size },
    }
    const withMeta = persistEntries([metaEntry, ...next])
    emitAuditUpdated()
    return withMeta
  }
  return next
}

/**
 * Kosongkan tampilan log di perangkat ini, lalu catat satu entri.
 * Master tetap menyimpan semua (append-only); tidak muncul lagi setelah hydrate.
 */
export function clearLogs(): AuditEntry[] {
  const clearedAt = new Date().toISOString()
  saveHidden({ ...loadHidden(), before: clearedAt })
  try {
    localStorage.removeItem(AUDIT_LOG_KEY)
  } catch {
    /* ignore */
  }
  const cleared: AuditEntry = {
    id: newEntryId(),
    at: clearedAt,
    actor: getCurrentActor(),
    action: "settings-change",
    module: "Settings",
    entity: "Audit Log",
    details: "Audit log view cleared on this device (master keeps the full log).",
  }
  const next = persistEntries([cleared])
  emitAuditUpdated()
  return next
}

/* ── Pure helpers (filtering / stats / formatting) ─────────────────── */

/** null = semua waktu; PeriodRange = filter rentang tanggal. */
export type AuditDateRange = PeriodRange | null

export type AuditFilters = {
  query?: string
  actions?: string[]
  modules?: string[]
  /** null / undefined = semua waktu */
  range?: PeriodRange | null
}

export function filterAuditEntries(
  entries: AuditEntry[],
  filters: AuditFilters,
  _now: Date = new Date(),
): AuditEntry[] {
  const query = (filters.query ?? "").trim().toLowerCase()
  const actions = new Set(filters.actions ?? [])
  const modules = new Set(filters.modules ?? [])
  const range = filters.range === undefined ? monthToDateRange() : filters.range
  return entries.filter((entry) => {
    if (range && !isWithinPeriod(entry.at, range)) return false
    if (actions.size > 0 && !actions.has(entry.action)) return false
    if (modules.size > 0 && !modules.has(entry.module)) return false
    if (query) {
      const haystack =
        `${entry.actor.name} ${entry.actor.username} ${entry.actor.role ?? ""} ${entry.action} ${entry.module} ${entry.entity} ${entry.details}`.toLowerCase()
      if (!haystack.includes(query)) return false
    }
    return true
  })
}

export type AuditSummary = {
  total: number
  today: number
  /** Distinct actor usernames seen in the last 7 days. */
  activeActors: number
  /** login + logout (+ activate) events — the "security" slice of the log. */
  securityEvents: number
}

const SECURITY_ACTIONS: ReadonlySet<string> = new Set([
  "login",
  "logout",
  "activate",
])

export function summarizeAuditEntries(
  entries: AuditEntry[],
  now: Date = new Date(),
): AuditSummary {
  const todayStart = startOfToday(now)
  const weekStart = now.getTime() - 7 * DAY_MS
  let today = 0
  let securityEvents = 0
  const actors = new Set<string>()
  for (const entry of entries) {
    const at = new Date(entry.at).getTime()
    if (at >= todayStart) today += 1
    if (at >= weekStart) actors.add(entry.actor.username)
    if (SECURITY_ACTIONS.has(entry.action)) securityEvents += 1
  }
  return {
    total: entries.length,
    today,
    activeActors: actors.size,
    securityEvents,
  }
}

/** Waktu relatif berbahasa Indonesia ("2 jam lalu"). */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  return formatWaktuRelatif(iso, now)
}

/** Stempel waktu audit dalam WIB ("29 Okt 2026 14.05 WIB"). */
export function formatAuditTimestamp(iso: string): string {
  return formatTanggal(iso)
}

const AUDIT_ACTION_LABELS_ID: Record<string, string> = {
  create: "Buat",
  update: "Ubah",
  delete: "Hapus",
  approve: "Setujui",
  reject: "Tolak",
  login: "Masuk",
  logout: "Keluar",
  export: "Ekspor",
  print: "Cetak",
  activate: "Aktivasi",
  "status-change": "Ubah status",
  "settings-change": "Ubah pengaturan",
  "gr-reverse": "Balik penerimaan",
  "gr-reverse-repair": "Perbaiki pembalik penerimaan",
  "gr-revise": "Revisi penerimaan",
}

/** Label aksi audit — Bahasa Indonesia bawaan; Inggris bila UI diset English. */
export function auditActionLabel(action: string): string {
  let lang = "id"
  try {
    lang = typeof localStorage !== "undefined" && localStorage.getItem("starter.ui-language") === "en" ? "en" : "id"
  } catch {
    /* non-browser */
  }
  if (lang === "id" && AUDIT_ACTION_LABELS_ID[action]) return AUDIT_ACTION_LABELS_ID[action]
  return action
    .split("-")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(" ")
}
