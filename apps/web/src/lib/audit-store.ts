import { getSession } from "@/lib/auth"

/**
 * Audit Logs — frontend/localStorage only, reusable recorder foundation.
 *
 * Storage: `starter.settings.audit-logs` (aligns with
 * `starter.settings.approvals`). Entries are newest-first and capped at
 * `AUDIT_RETENTION_LIMIT` (500): `recordAudit` prepends and slices, so the
 * oldest events fall off — there is no server-side archive in this starter.
 *
 * How other stores/pages should instrument (future, opt-in per action):
 *
 *   import { recordAudit } from "@/lib/audit-store"
 *   recordAudit({
 *     action: "create",                       // AuditAction union below
 *     module: "Procurement & Purchasing",     // ERP module label, "Settings", or "Auth"
 *     entity: "Purchase Order PO-1001",       // "<Type> <human label/number>"
 *     details: "Created for vendor Acme, total Rp 1.250.000",
 *     metadata: { poId, total },              // optional, JSON-serializable only
 *   })
 *
 * The actor is resolved automatically via `getCurrentActor()` (auth session
 * → team lookup → demo fallback), so callers normally omit it. Pass `actor`
 * only for events about someone else (e.g. an admin editing another user).
 *
 * NEVER record sensitive data: no passwords, tokens, session ids, or license
 * private keys / full license payloads. Record *that* something happened
 * (and safe ids/labels), not secrets. Keep `details` to one short sentence.
 *
 * Currently instrumented for real: login/logout (auth flow) and this panel's
 * own Export / Clear / Test Event actions. Everything else in the seed data
 * below is simulated demo history until module pages adopt `recordAudit`.
 */

export const AUDIT_LOG_KEY = "starter.settings.audit-logs"
export const AUDIT_LOG_UPDATED_EVENT = "audit-log-updated"
export const AUDIT_RETENTION_LIMIT = 500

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
  name: "Demo User",
  username: "demo",
}

/**
 * Single place that resolves "who is acting right now" — swap this when a
 * real auth/current-user system lands. Today: the demo auth session
 * (`starter.auth.session` via `getSession()`), enriched with username/role
 * from the team store (`starter.team`) when the email matches a member;
 * otherwise the demo constant.
 */
export function getCurrentActor(): AuditActor {
  try {
    const session = getSession()
    if (!session?.email) return { ...FALLBACK_ACTOR }
    const email = session.email.trim().toLowerCase()
    const username = email.split("@")[0] || FALLBACK_ACTOR.username
    let role: string | undefined
    try {
      const raw = localStorage.getItem("starter.team")
      const team = raw ? (JSON.parse(raw) as Array<Record<string, unknown>>) : []
      const member = Array.isArray(team)
        ? team.find(
            (m) => typeof m?.email === "string" && m.email.toLowerCase() === email,
          )
        : undefined
      if (member) {
        if (typeof member.username === "string" && member.username) {
          return {
            username: member.username,
            name:
              typeof member.name === "string" && member.name
                ? member.name
                : session.name || FALLBACK_ACTOR.name,
            role: typeof member.role === "string" ? member.role : undefined,
          }
        }
        if (typeof member.role === "string") role = member.role
      }
    } catch {
      // Team store unreadable — session identity is enough.
    }
    return { username, name: session.name || FALLBACK_ACTOR.name, role }
  } catch {
    return { ...FALLBACK_ACTOR }
  }
}

/* ── Seed actors (mirror starter.team seed members in team-page.tsx) ── */

const ACTORS = {
  eddie: { username: "eddielake", name: "Eddie Lake", role: "superadmin" },
  jamik: { username: "jamiktash", name: "Jamik Tashpulatov", role: "admin" },
  demo: { username: "demouser", name: "Demo User", role: "manager" },
  alex: { username: "alexrivera", name: "Alex Rivera", role: "cashier" },
} satisfies Record<string, AuditActor>

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString()
}

type SeedSpec = Omit<AuditEntry, "id" | "at"> & { hoursAgo: number }

const SEED_SPECS: SeedSpec[] = [
  { hoursAgo: 0.4, actor: ACTORS.demo, action: "login", module: "Auth", entity: "Session demo@starter.local", details: "Signed in with the demo account." },
  { hoursAgo: 0.9, actor: ACTORS.jamik, action: "create", module: "Procurement & Purchasing", entity: "Purchase Order PO-1001", details: "Created purchase order for vendor supplies.", metadata: { document: "PO-1001", source: "seed" } },
  { hoursAgo: 1.6, actor: ACTORS.eddie, action: "approve", module: "Finance & Accounting", entity: "Expense EXP-2041", details: "Approved expense claim after final review.", metadata: { workflow: "Expense Approval", step: "Final approval" } },
  { hoursAgo: 2.4, actor: ACTORS.demo, action: "update", module: "Inventory & Warehouse", entity: "Item Master SKU-1001", details: "Updated item details and product picture." },
  { hoursAgo: 3.5, actor: ACTORS.jamik, action: "status-change", module: "Inventory & Warehouse", entity: "Stock Taking ST-1001", details: "Posted stock taking session; variances booked to the movement ledger.", metadata: { session: "ST-1001", status: "completed" } },
  { hoursAgo: 4.8, actor: ACTORS.eddie, action: "approve", module: "Human Resources & Payroll", entity: "Payroll Run PAY-2026-10", details: "Approved the October payroll run for disbursement." },
  { hoursAgo: 5.6, actor: ACTORS.demo, action: "approve", module: "Human Resources & Payroll", entity: "Leave Request LV-118", details: "Approved 3 days of annual leave." },
  { hoursAgo: 6.7, actor: ACTORS.demo, action: "activate", module: "Settings", entity: "License", details: "Activated workspace license.", metadata: { plan: "Starter", source: "license-settings" } },
  { hoursAgo: 7.9, actor: ACTORS.demo, action: "settings-change", module: "Settings", entity: "Company Profile", details: "Updated company profile details used on print and export headers." },
  { hoursAgo: 9.2, actor: ACTORS.eddie, action: "update", module: "Settings", entity: "User alexrivera", details: "Updated user role assignment.", metadata: { username: "alexrivera", field: "role" } },
  { hoursAgo: 11, actor: ACTORS.demo, action: "export", module: "Inventory & Warehouse", entity: "Inventory Valuation Report", details: "Exported valuations CSV.", metadata: { format: "csv", report: "valuations" } },
  { hoursAgo: 13, actor: ACTORS.alex, action: "delete", module: "Sales & CRM", entity: "Quotation QT-1042", details: "Deleted a draft sales quotation." },
  { hoursAgo: 15, actor: ACTORS.jamik, action: "status-change", module: "Manufacturing & Production", entity: "Quality Check QC-1001", details: "Finalized quality check with a pass result.", metadata: { document: "QC-1001", result: "pass" } },
  { hoursAgo: 21, actor: ACTORS.jamik, action: "login", module: "Auth", entity: "Session jamik@starter.local", details: "Signed in." },
  { hoursAgo: 26, actor: ACTORS.alex, action: "create", module: "Sales & CRM", entity: "Sales Order SO-2091", details: "Created a sales order from POS checkout." },
  { hoursAgo: 29, actor: ACTORS.jamik, action: "approve", module: "Procurement & Purchasing", entity: "Purchase Requisition PR-1007", details: "Approved purchase requisition for restocking." },
  { hoursAgo: 33, actor: ACTORS.demo, action: "update", module: "Sales & CRM", entity: "Customer CUS-031", details: "Updated customer contact information." },
  { hoursAgo: 37, actor: ACTORS.demo, action: "print", module: "Sales & CRM", entity: "Invoice INV-2026-091", details: "Printed customer invoice." },
  { hoursAgo: 41, actor: ACTORS.eddie, action: "reject", module: "Finance & Accounting", entity: "Expense EXP-2037", details: "Rejected expense claim — receipt missing.", metadata: { workflow: "Expense Approval", reason: "receipt missing" } },
  { hoursAgo: 45, actor: ACTORS.jamik, action: "create", module: "Inventory & Warehouse", entity: "Stock Movement ADJ-551", details: "Booked a manual stock adjustment." },
  { hoursAgo: 49, actor: ACTORS.demo, action: "logout", module: "Auth", entity: "Session demo@starter.local", details: "Signed out." },
  { hoursAgo: 53, actor: ACTORS.eddie, action: "login", module: "Auth", entity: "Session eddie@starter.local", details: "Signed in." },
  { hoursAgo: 57, actor: ACTORS.eddie, action: "settings-change", module: "Settings", entity: "Tax Settings", details: "Changed the default sales tax rate." },
  { hoursAgo: 62, actor: ACTORS.demo, action: "create", module: "Human Resources & Payroll", entity: "Employee EMP-1048", details: "Added a new employee record." },
  { hoursAgo: 67, actor: ACTORS.jamik, action: "export", module: "Finance & Accounting", entity: "General Ledger Report", details: "Exported general ledger CSV.", metadata: { format: "csv", report: "general-ledger" } },
  { hoursAgo: 71, actor: ACTORS.alex, action: "status-change", module: "Sales & CRM", entity: "Delivery Order DO-3077", details: "Marked delivery order as shipped." },
]

function seedEntries(): AuditEntry[] {
  return SEED_SPECS.map((spec, index) => {
    const { hoursAgo: offset, ...entry } = spec
    return { ...entry, id: `seed-audit-${index + 1}`, at: hoursAgo(offset) }
  }).sort((a, b) => b.at.localeCompare(a.at))
}

function normalizeEntry(raw: unknown): AuditEntry | null {
  if (!raw || typeof raw !== "object") return null
  const e = raw as Partial<AuditEntry>
  if (typeof e.id !== "string" || typeof e.at !== "string") return null
  const actor = (e.actor ?? {}) as Partial<AuditActor>
  return {
    id: e.id,
    at: e.at,
    actor: {
      username: typeof actor.username === "string" && actor.username ? actor.username : FALLBACK_ACTOR.username,
      name: typeof actor.name === "string" && actor.name ? actor.name : FALLBACK_ACTOR.name,
      role: typeof actor.role === "string" ? actor.role : undefined,
    },
    action: (typeof e.action === "string" && e.action ? e.action : "update") as AuditAction,
    module: typeof e.module === "string" && e.module ? e.module : "Settings",
    entity: typeof e.entity === "string" ? e.entity : "—",
    details: typeof e.details === "string" ? e.details : "",
    metadata:
      e.metadata && typeof e.metadata === "object" && !Array.isArray(e.metadata)
        ? (e.metadata as Record<string, unknown>)
        : undefined,
  }
}

function persistEntries(entries: AuditEntry[]): AuditEntry[] {
  const capped = [...entries]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, AUDIT_RETENTION_LIMIT)
  try {
    localStorage.setItem(AUDIT_LOG_KEY, JSON.stringify(capped))
  } catch {
    // Storage full / unavailable — in-memory value still returned.
  }
  return capped
}

function emitAuditUpdated() {
  try {
    window.dispatchEvent(new Event(AUDIT_LOG_UPDATED_EVENT))
  } catch {
    // Non-browser context — nothing to notify.
  }
}

/** All entries, newest first. Seeds (~26 demo events, last 3 days) on first run. */
export function loadEntries(): AuditEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_LOG_KEY)
    if (!raw) return persistEntries(seedEntries())
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return persistEntries(seedEntries())
    const entries = parsed
      .map(normalizeEntry)
      .filter((e): e is AuditEntry => e !== null)
    if (entries.length === 0 && parsed.length === 0) return entries // explicitly cleared marker handled by clearLogs()
    return entries.length
      ? [...entries].sort((a, b) => b.at.localeCompare(a.at))
      : persistEntries(seedEntries())
  } catch {
    return persistEntries(seedEntries())
  }
}

function newEntryId(): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return `audit-${crypto.randomUUID()}`
    }
  } catch {
    // fall through
  }
  return `audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

/**
 * Append one event (newest-first, capped at 500) and notify listeners.
 * This is the recorder API future instrumentation should call — see the
 * file header for usage and the no-sensitive-data rule.
 */
export function recordAudit(input: RecordAuditInput): AuditEntry {
  const entry: AuditEntry = {
    id: newEntryId(),
    at: input.at ?? new Date().toISOString(),
    actor: input.actor ?? getCurrentActor(),
    action: input.action,
    module: input.module,
    entity: input.entity,
    details: input.details,
    metadata: input.metadata,
  }
  persistEntries([entry, ...loadEntries()])
  emitAuditUpdated()
  return entry
}

/**
 * Wipe the log, then record a single fresh `settings-change` entry
 * ("Audit logs cleared") so the clear itself stays traceable.
 * Returns the resulting 1-entry log.
 */
export function clearLogs(): AuditEntry[] {
  try {
    localStorage.removeItem(AUDIT_LOG_KEY)
  } catch {
    // ignore — persist below rewrites the key anyway
  }
  const cleared: AuditEntry = {
    id: newEntryId(),
    at: new Date().toISOString(),
    actor: getCurrentActor(),
    action: "settings-change",
    module: "Settings",
    entity: "Audit Log",
    details: "Audit logs cleared.",
  }
  const next = persistEntries([cleared])
  emitAuditUpdated()
  return next
}

/* ── Pure helpers (filtering / stats / formatting) ─────────────────── */

export type AuditDateRange = "today" | "7d" | "30d" | "all"

export type AuditFilters = {
  query?: string
  actions?: string[]
  modules?: string[]
  range?: AuditDateRange
}

const DAY_MS = 86_400_000

function startOfToday(from: Date): number {
  const d = new Date(from)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function filterAuditEntries(
  entries: AuditEntry[],
  filters: AuditFilters,
  now: Date = new Date(),
): AuditEntry[] {
  const query = (filters.query ?? "").trim().toLowerCase()
  const actions = new Set(filters.actions ?? [])
  const modules = new Set(filters.modules ?? [])
  const range = filters.range ?? "all"
  const rangeStart =
    range === "today"
      ? startOfToday(now)
      : range === "7d"
        ? now.getTime() - 7 * DAY_MS
        : range === "30d"
          ? now.getTime() - 30 * DAY_MS
          : null
  return entries.filter((entry) => {
    if (rangeStart !== null && new Date(entry.at).getTime() < rangeStart) return false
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

const SECURITY_ACTIONS: ReadonlySet<string> = new Set(["login", "logout", "activate"])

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
  return { total: entries.length, today, activeActors: actors.size, securityEvents }
}

/** "just now" / "5 min ago" / "2 h ago" / "3 d ago", then a locale date. */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const diffMs = now.getTime() - new Date(iso).getTime()
  if (Number.isNaN(diffMs)) return "—"
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} d ago`
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  })
}

export function formatAuditTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function auditActionLabel(action: string): string {
  return action
    .split("-")
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(" ")
}
