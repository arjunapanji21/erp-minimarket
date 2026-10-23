/**
 * POS security & shift foundation (local starter implementation).
 *
 * Implements the agreed model: configurable POS security presets
 * (Autopilot / Seimbang / Ketat), account-based cashiers (never free-text),
 * per-user POS PINs, risk-based supervisor approval, held bills, and
 * always-on audit (callers record events via `recordAudit`).
 *
 * Production note: PIN hashes here are PBKDF2 (WebCrypto) in localStorage
 * for the offline starter. In the NestJS master topology the same policy
 * evaluation must be enforced server-side with Argon2id hashes — the UI
 * gate alone is not a security boundary.
 */

export const POS_SECURITY_KEY = "starter.pos.security-policy"
export const POS_SECURITY_EVENT = "starter:pos-security"
export const POS_SHIFT_KEY = "starter.pos.shift-v2"
export const POS_HELD_KEY = "starter.pos.held-bills"
export const POS_SHIFT_HISTORY_KEY = "starter.pos.shift-history"
export const POS_PIN_KEY = "starter.pos.pin-credentials"

export type PosPreset = "autopilot" | "balanced" | "strict" | "custom"
export type ApprovalMode = "allow" | "reason" | "supervisor" | "owner" | "deny"
export type ApprovalRule = { mode: ApprovalMode; freeUpTo: number }

export type PosSecurityPolicy = {
  preset: PosPreset
  singleOperatorMode: boolean
  shiftMode: "manual" | "auto-on-first-sale" | "virtual-daily"
  requireOpeningCash: boolean
  defaultOpeningCash: number
  requireCloseCount: boolean
  cashVarianceTolerance: number
  approvalSessionSeconds: number
  rules: {
    voidLine: ApprovalRule
    clearCart: ApprovalRule
    discardHeldBill: ApprovalRule
    resumeOtherHeldBill: ApprovalRule
    refundSale: ApprovalRule
    manualDiscount: ApprovalRule
  }
}

export const POS_PRESET_LABELS: Record<Exclude<PosPreset, "custom">, string> = {
  autopilot: "Autopilot",
  balanced: "Seimbang",
  strict: "Ketat",
}

export function presetPolicy(preset: Exclude<PosPreset, "custom">): PosSecurityPolicy {
  if (preset === "autopilot") {
    return {
      preset,
      singleOperatorMode: true,
      shiftMode: "auto-on-first-sale",
      requireOpeningCash: false,
      defaultOpeningCash: 0,
      requireCloseCount: false,
      cashVarianceTolerance: 10,
      approvalSessionSeconds: 120,
      rules: {
        voidLine: { mode: "reason", freeUpTo: 0 },
        clearCart: { mode: "reason", freeUpTo: 0 },
        discardHeldBill: { mode: "reason", freeUpTo: 0 },
        resumeOtherHeldBill: { mode: "reason", freeUpTo: 0 },
        refundSale: { mode: "reason", freeUpTo: 0 },
        manualDiscount: { mode: "reason", freeUpTo: 0 },
      },
    }
  }
  if (preset === "strict") {
    return {
      preset,
      singleOperatorMode: false,
      shiftMode: "manual",
      requireOpeningCash: true,
      defaultOpeningCash: 0,
      requireCloseCount: true,
      cashVarianceTolerance: 0,
      approvalSessionSeconds: 30,
      rules: {
        voidLine: { mode: "supervisor", freeUpTo: 0 },
        clearCart: { mode: "supervisor", freeUpTo: 0 },
        discardHeldBill: { mode: "supervisor", freeUpTo: 0 },
        resumeOtherHeldBill: { mode: "supervisor", freeUpTo: 0 },
        refundSale: { mode: "supervisor", freeUpTo: 0 },
        manualDiscount: { mode: "supervisor", freeUpTo: 0 },
      },
    }
  }
  return {
    preset,
    singleOperatorMode: false,
    shiftMode: "manual",
    requireOpeningCash: true,
    defaultOpeningCash: 0,
    requireCloseCount: true,
    cashVarianceTolerance: 5,
    approvalSessionSeconds: 60,
    rules: {
      voidLine: { mode: "supervisor", freeUpTo: 25 },
      clearCart: { mode: "supervisor", freeUpTo: 50 },
      discardHeldBill: { mode: "supervisor", freeUpTo: 50 },
      resumeOtherHeldBill: { mode: "supervisor", freeUpTo: 0 },
      refundSale: { mode: "supervisor", freeUpTo: 0 },
      manualDiscount: { mode: "supervisor", freeUpTo: 10 },
    },
  }
}

export const DEFAULT_POS_POLICY: PosSecurityPolicy = presetPolicy("balanced")

export function loadPosPolicy(): PosSecurityPolicy {
  try {
    const raw = localStorage.getItem(POS_SECURITY_KEY)
    if (!raw) return { ...DEFAULT_POS_POLICY }
    const parsed = JSON.parse(raw) as Partial<PosSecurityPolicy>
    const base = presetPolicy(
      parsed.preset === "autopilot" || parsed.preset === "strict" ? parsed.preset : "balanced",
    )
    return {
      ...base,
      ...parsed,
      preset: (parsed.preset as PosPreset) ?? base.preset,
      rules: { ...base.rules, ...(parsed.rules ?? {}) },
    }
  } catch {
    return { ...DEFAULT_POS_POLICY }
  }
}

export function savePosPolicy(policy: PosSecurityPolicy): PosSecurityPolicy {
  localStorage.setItem(POS_SECURITY_KEY, JSON.stringify(policy))
  try {
    window.dispatchEvent(new Event(POS_SECURITY_EVENT))
  } catch {
    // non-browser
  }
  return policy
}

/* ── Operators (account roster — never free-text cashier names) ─────── */

export type PosOperator = {
  username: string
  name: string
  email: string
  role: string
  status: string
}

const DEFAULT_OPERATORS: PosOperator[] = [
  { username: "eddielake", name: "Eddie Lake", email: "eddie@starter.local", role: "superadmin", status: "active" },
  { username: "jamiktash", name: "Jamik Tashpulatov", email: "jamik@starter.local", role: "admin", status: "active" },
  { username: "demouser", name: "Demo User", email: "demo@starter.local", role: "manager", status: "active" },
  { username: "alexrivera", name: "Alex Rivera", email: "alex@starter.local", role: "cashier", status: "active" },
  { username: "morganlee", name: "Morgan Lee", email: "morgan@starter.local", role: "cashier", status: "active" },
]

export function loadPosOperators(): PosOperator[] {
  try {
    const raw = localStorage.getItem("starter.team")
    if (!raw) return DEFAULT_OPERATORS
    const parsed = JSON.parse(raw) as Array<Record<string, unknown>>
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_OPERATORS
    const ops = parsed
      .filter((m) => m && typeof m.name === "string")
      .map((m) => ({
        username: typeof m.username === "string" && m.username ? m.username : String(m.email ?? m.name).split("@")[0]!.toLowerCase(),
        name: String(m.name),
        email: typeof m.email === "string" ? m.email : "",
        role: typeof m.role === "string" ? m.role : "cashier",
        status: typeof m.status === "string" ? m.status : "active",
      }))
      .filter((o) => o.status === "active")
    return ops.length ? ops : DEFAULT_OPERATORS
  } catch {
    return DEFAULT_OPERATORS
  }
}

export function isPrivilegedRole(role: string | undefined): boolean {
  if (!role) return false
  const r = role.toLowerCase()
  return r === "superadmin" || r === "admin" || r === "manager" || r.includes("supervisor") || r === "owner"
}

export function isOwnerRole(role: string | undefined): boolean {
  if (!role) return false
  const r = role.toLowerCase()
  return r === "superadmin" || r === "owner"
}

/* ── PIN credentials (PBKDF2 via WebCrypto; demo bootstrap PINs) ───── */

/** Demo bootstrap PINs — user is forced to replace them via Settings in real deployments. */
export const DEMO_POS_PINS: Record<string, string> = {
  eddielake: "111111",
  jamiktash: "222222",
  demouser: "333333",
  alexrivera: "444444",
  morganlee: "555555",
}

type PinCredential = { salt: string; hash: string; updatedAt: string }

function loadCredentials(): Record<string, PinCredential> {
  try {
    return JSON.parse(localStorage.getItem(POS_PIN_KEY) ?? "{}") as Record<string, PinCredential>
  } catch {
    return {}
  }
}

function randomSalt(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
}

async function hashPin(pin: string, salt: string): Promise<string> {
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"])
    const bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations: 50_000, hash: "SHA-256" },
      key,
      256,
    )
    return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("")
  } catch {
    // Non-secure fallback for environments without WebCrypto (demo only).
    let h = 0
    const s = `${salt}:${pin}`
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
    return `fallback-${h}`
  }
}

export async function setPosPin(username: string, pin: string): Promise<void> {
  const salt = randomSalt()
  const credentials = loadCredentials()
  credentials[username] = { salt, hash: await hashPin(pin, salt), updatedAt: new Date().toISOString() }
  localStorage.setItem(POS_PIN_KEY, JSON.stringify(credentials))
}

export function hasPosPin(username: string): boolean {
  return Boolean(loadCredentials()[username] || DEMO_POS_PINS[username])
}

export async function verifyPosPin(username: string, pin: string): Promise<boolean> {
  if (!/^\d{4,6}$/.test(pin)) return false
  const credentials = loadCredentials()
  const existing = credentials[username]
  if (!existing) {
    if (DEMO_POS_PINS[username] === pin) {
      await setPosPin(username, pin)
      return true
    }
    return false
  }
  return (await hashPin(pin, existing.salt)) === existing.hash
}

/* ── Policy evaluation ─────────────────────────────────────────────── */

export type PosActionKind = "voidLine" | "clearCart" | "discardHeldBill" | "resumeOtherHeldBill" | "refundSale" | "manualDiscount"
export type ActionRequirement = "allow" | "reason" | "supervisor" | "owner" | "deny"

export function evaluatePosAction(input: {
  action: PosActionKind
  actorRole: string | undefined
  amount: number
  policy: PosSecurityPolicy
}): { requirement: ActionRequirement; reasonRequired: boolean } {
  const rule = input.policy.rules[input.action]
  if (rule.mode === "deny") return { requirement: "deny", reasonRequired: true }
  if (rule.mode === "allow") return { requirement: "allow", reasonRequired: false }
  // Under the free threshold, a PIN rule degrades to reason-only.
  const effective: ApprovalMode =
    rule.mode !== "reason" && input.amount <= rule.freeUpTo ? "reason" : rule.mode
  if (effective === "reason") return { requirement: "reason", reasonRequired: true }
  // Privileged operators and single-operator businesses self-approve with a reason.
  if (input.policy.singleOperatorMode || isPrivilegedRole(input.actorRole)) {
    return { requirement: "reason", reasonRequired: true }
  }
  return { requirement: effective === "owner" ? "owner" : "supervisor", reasonRequired: true }
}

/* ── Shift & held bills ────────────────────────────────────────────── */

export type PosShiftRecord = {
  id: string
  cashierUsername: string
  cashierName: string
  openedAt: string
  openingCash: number
  transactionCount: number
  cashSalesTotal: number
  virtual: boolean
}

export type PosHeldBill = {
  id: string
  label: string
  createdAt: string
  cashierUsername: string
  cashierName: string
  lines: { productId: string; quantity: number; unit?: string }[]
  total: number
  status: "held" | "discarded"
  discardedAt?: string
  discardReason?: string
}

export function loadActiveShift(): PosShiftRecord | null {
  try {
    const raw = localStorage.getItem(POS_SHIFT_KEY)
    return raw ? (JSON.parse(raw) as PosShiftRecord) : null
  } catch {
    return null
  }
}

export function saveActiveShift(shift: PosShiftRecord | null): void {
  try {
    if (shift) localStorage.setItem(POS_SHIFT_KEY, JSON.stringify(shift))
    else localStorage.removeItem(POS_SHIFT_KEY)
  } catch {
    // storage unavailable
  }
}

export function loadHeldBills(): PosHeldBill[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(POS_HELD_KEY) ?? "[]") as PosHeldBill[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveHeldBills(bills: PosHeldBill[]): void {
  localStorage.setItem(POS_HELD_KEY, JSON.stringify(bills))
}

export type ShiftHistoryEntry = PosShiftRecord & {
  closedAt: string
  countedCash: number | null
  expectedCash: number
  variance: number | null
  closedBy: string
}

export function loadShiftHistory(): ShiftHistoryEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(POS_SHIFT_HISTORY_KEY) ?? "[]") as ShiftHistoryEntry[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function appendShiftHistory(entry: ShiftHistoryEntry): void {
  try {
    const raw = JSON.parse(localStorage.getItem(POS_SHIFT_HISTORY_KEY) ?? "[]") as ShiftHistoryEntry[]
    localStorage.setItem(POS_SHIFT_HISTORY_KEY, JSON.stringify([entry, ...raw].slice(0, 100)))
  } catch {
    // storage unavailable
  }
}

export function expectedShiftCash(
  shift: PosShiftRecord,
  movements: { kind: "cash-in" | "cash-out"; amount: number; shiftId: string }[] = [],
): number {
  let total = shift.openingCash + shift.cashSalesTotal
  for (const m of movements) {
    if (m.shiftId !== shift.id) continue
    total += m.kind === "cash-in" ? m.amount : -m.amount
  }
  return total
}
