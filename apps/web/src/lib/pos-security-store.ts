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
export const POS_SHIFT_EVENT = "starter:pos-shift"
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
  /**
   * @deprecated r8 — toleransi selisih kas kini kebijakan toko di master (`StorePolicy`,
   * default kosong). Field dipertahankan agar kebijakan tersimpan lama tetap terbaca.
   */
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
      cashVarianceTolerance: 10_000,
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
    // E20: ambang dalam Rupiah (bukan skala USD 25/50/10).
    cashVarianceTolerance: 5_000,
    approvalSessionSeconds: 60,
    rules: {
      voidLine: { mode: "supervisor", freeUpTo: 20_000 },
      clearCart: { mode: "supervisor", freeUpTo: 50_000 },
      discardHeldBill: { mode: "supervisor", freeUpTo: 50_000 },
      resumeOtherHeldBill: { mode: "supervisor", freeUpTo: 0 },
      // r8: default longgar — refund/void cukup alasan (tercatat di audit). Approval manager
      // diaktifkan lewat "Refund/void butuh approval manager" di Kebijakan & Keamanan Toko.
      refundSale: { mode: "reason", freeUpTo: 0 },
      manualDiscount: { mode: "supervisor", freeUpTo: 5_000 },
    },
  }
}

/** Nilai preset lama (skala USD) — kebijakan tersimpan yang persis sama dinaikkan ke Rupiah (E20). */
const LEGACY_USD_BALANCED = { voidLine: 25, clearCart: 50, discardHeldBill: 50, manualDiscount: 10 } as const

export function upgradeLegacyPolicy(parsed: Partial<PosSecurityPolicy>): Partial<PosSecurityPolicy> {
  const rules = parsed.rules as Partial<PosSecurityPolicy["rules"]> | undefined
  const tolerance = parsed.cashVarianceTolerance
  if (parsed.preset === "balanced") {
    const legacyRules =
      !rules ||
      (Object.keys(LEGACY_USD_BALANCED) as Array<keyof typeof LEGACY_USD_BALANCED>).every(
        (key) => rules[key] === undefined || rules[key]?.freeUpTo === LEGACY_USD_BALANCED[key],
      )
    if (legacyRules && (tolerance === undefined || tolerance === 5)) {
      const fresh = presetPolicy("balanced")
      return { ...parsed, cashVarianceTolerance: fresh.cashVarianceTolerance, rules: fresh.rules }
    }
  }
  // r8: preset Seimbang lama (refund = PIN supervisor) → cukup alasan. Kustom tidak disentuh.
  if (parsed.preset === "balanced" && rules?.refundSale?.mode === "supervisor" && rules.refundSale.freeUpTo === 0) {
    return { ...parsed, rules: { ...(rules as PosSecurityPolicy["rules"]), refundSale: { mode: "reason", freeUpTo: 0 } } }
  }
  if (parsed.preset === "autopilot" && tolerance === 10) {
    return { ...parsed, cashVarianceTolerance: presetPolicy("autopilot").cashVarianceTolerance }
  }
  return parsed
}

export const DEFAULT_POS_POLICY: PosSecurityPolicy = presetPolicy("balanced")

export function loadPosPolicy(): PosSecurityPolicy {
  try {
    const raw = localStorage.getItem(POS_SECURITY_KEY)
    if (!raw) return { ...DEFAULT_POS_POLICY }
    const parsed = upgradeLegacyPolicy(JSON.parse(raw) as Partial<PosSecurityPolicy>)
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
  void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
    syncStorageKeyToNest(POS_SECURITY_KEY, policy)
  })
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

const DEFAULT_OPERATORS: PosOperator[] = []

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
    return ops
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

/* ── PIN credentials (PBKDF2 via WebCrypto) ───── */

/** Legacy empty map — PIN diisi dari Settings → POS Security. */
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
    // Non-secure fallback when WebCrypto is unavailable (rare / embedded).
    let h = 0
    const s = `${salt}:${pin}`
    for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0
    return `fallback-${h}`
  }
}

export async function setPosPin(
  username: string,
  pin: string,
  options: { skipMaster?: boolean } = {},
): Promise<void> {
  const salt = randomSalt()
  const credentials = loadCredentials()
  credentials[username] = { salt, hash: await hashPin(pin, salt), updatedAt: new Date().toISOString() }
  localStorage.setItem(POS_PIN_KEY, JSON.stringify(credentials))
  if (options.skipMaster) return
  // Dual-write Nest (scrypt) agar slave verifikasi ke master.
  try {
    const { registerUserOnMaster } = await import("@/lib/pos-master-sync")
    const key = username.trim().toLowerCase()
    let name = key
    let role = "cashier"
    try {
      const raw = localStorage.getItem("starter.team")
      const team = raw ? (JSON.parse(raw) as Array<{ email?: string; name?: string; role?: string }>) : []
      const member = Array.isArray(team)
        ? team.find((m) => (m.email ?? "").trim().toLowerCase() === key || (m.name ?? "").trim().toLowerCase() === key)
        : undefined
      if (member?.name) name = member.name
      if (member?.role) role = member.role
    } catch {
      /* ignore */
    }
    void registerUserOnMaster({ username: key, name, role, pin })
  } catch {
    /* offline — lokal tetap berlaku */
  }
}

export function hasPosPin(username: string): boolean {
  return Boolean(loadCredentials()[username])
}

export async function verifyPosPin(username: string, pin: string): Promise<boolean> {
  if (!/^\d{4,6}$/.test(pin)) return false
  // Prefer Nest scrypt SoT bila API master terjangkau (multi-kasir).
  try {
    const { ensureLanDeviceToken, loadLanDeviceToken, resolveLanApiBaseUrl } = await import(
      "@/lib/lan-role-store"
    )
    const base = resolveLanApiBaseUrl()
    if (base) {
      const headers: Record<string, string> = { "content-type": "application/json" }
      const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
      if (token) headers["x-device-token"] = token
      const res = await fetch(`${base}/pos/pins/verify`, {
        method: "POST",
        headers,
        body: JSON.stringify({ username, pin }),
      })
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean }
        if (data.ok === true) return true
        // Master reachable dan menolak — jangan pakai hash lokal usang (fail-closed).
        if (data.ok === false) return false
      }
    }
  } catch {
    /* master unreachable → lokal */
  }
  return verifyPosPinLocal(username, pin)
}

async function verifyPosPinLocal(username: string, pin: string): Promise<boolean> {
  const credentials = loadCredentials()
  const existing = credentials[username]
  if (!existing) return false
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
  /** Retur/refund yang dibayar tunai dari laci shift ini (E12). */
  cashRefundTotal?: number
  /** Kas masuk/keluar yang sudah tercatat di master sebelum shift dilanjutkan di perangkat ini. */
  priorCashIn?: number
  priorCashOut?: number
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

export function normalizePosUsername(username: string): string {
  return username.trim().toLowerCase()
}

export function isShiftOwner(shift: PosShiftRecord, username: string): boolean {
  return normalizePosUsername(shift.cashierUsername) === normalizePosUsername(username)
}

/** Raw active shift in local storage (may belong to another cashier). */
export function peekActiveShift(): PosShiftRecord | null {
  try {
    const raw = localStorage.getItem(POS_SHIFT_KEY)
    return raw ? (JSON.parse(raw) as PosShiftRecord) : null
  } catch {
    return null
  }
}

/**
 * @deprecated Prefer resolveShiftAccess — raw load exposes foreign shifts.
 * Kept as alias of peek for older call sites.
 */
export function loadActiveShift(): PosShiftRecord | null {
  return peekActiveShift()
}

/** Owned shift for this user, plus any foreign open shift that must stay parked. */
export function resolveShiftAccess(username: string): {
  owned: PosShiftRecord | null
  foreign: PosShiftRecord | null
} {
  const active = peekActiveShift()
  if (!active) return { owned: null, foreign: null }
  if (isShiftOwner(active, username)) return { owned: active, foreign: null }
  return { owned: null, foreign: active }
}

function emitShiftChanged(): void {
  try {
    window.dispatchEvent(new Event(POS_SHIFT_EVENT))
  } catch {
    // non-browser
  }
}

export function saveActiveShift(shift: PosShiftRecord | null): void {
  try {
    const next = shift ? JSON.stringify(shift) : null
    const prev = localStorage.getItem(POS_SHIFT_KEY)
    if (next === null) {
      if (prev === null) return
      localStorage.removeItem(POS_SHIFT_KEY)
    } else {
      if (prev === next) return
      localStorage.setItem(POS_SHIFT_KEY, next)
    }
    emitShiftChanged()
  } catch {
    // storage unavailable
  }
}

/**
 * Persist only when the shift belongs to `username`.
 * Never wipe a foreign cashier's open shift from another session.
 */
export function persistOwnedShift(shift: PosShiftRecord | null, username: string): void {
  if (shift) {
    if (!isShiftOwner(shift, username)) return
    saveActiveShift(shift)
    return
  }
  const peek = peekActiveShift()
  if (peek && !isShiftOwner(peek, username)) return
  saveActiveShift(null)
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

export const POS_SHIFT_HISTORY_RETENTION = 500

export function loadShiftHistory(): ShiftHistoryEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(POS_SHIFT_HISTORY_KEY) ?? "[]") as ShiftHistoryEntry[]
    if (!Array.isArray(parsed)) return []
    let changed = false
    const next = parsed.map((entry) => {
      const opening = Number(entry.openingCash) || 0
      const sales = Number(entry.cashSalesTotal) || 0
      const counted = entry.countedCash
      const variance = entry.variance
      // Perbaiki riwayat: hitungan 0 + tanpa jual → selisih palsu −modal.
      if (
        opening > 0 &&
        sales === 0 &&
        counted === 0 &&
        variance != null &&
        Math.abs(Number(variance) + opening) < 1e-6
      ) {
        changed = true
        return {
          ...entry,
          countedCash: opening,
          expectedCash: opening,
          variance: 0,
        }
      }
      return entry
    })
    if (changed) {
      try {
        localStorage.setItem(
          POS_SHIFT_HISTORY_KEY,
          JSON.stringify(next.slice(0, POS_SHIFT_HISTORY_RETENTION)),
        )
      } catch {
        /* ignore */
      }
    }
    return next
  } catch {
    return []
  }
}

/** Ganti seluruh riwayat shift lokal (pemangkasan working set register). */
export function saveShiftHistory(entries: ShiftHistoryEntry[]): void {
  try {
    localStorage.setItem(POS_SHIFT_HISTORY_KEY, JSON.stringify(entries))
  } catch {
    /* kuota penuh: dicoba lagi pada boot berikutnya */
  }
}

export function appendShiftHistory(entry: ShiftHistoryEntry): void {
  try {
    const raw = JSON.parse(localStorage.getItem(POS_SHIFT_HISTORY_KEY) ?? "[]") as ShiftHistoryEntry[]
    localStorage.setItem(
      POS_SHIFT_HISTORY_KEY,
      JSON.stringify([entry, ...raw].slice(0, POS_SHIFT_HISTORY_RETENTION)),
    )
  } catch {
    // storage unavailable
  }
}

/** Merge riwayat shift (migrasi) — idempoten by id. */
export function upsertShiftHistory(entries: ShiftHistoryEntry[]): number {
  try {
    const byId = new Map<string, ShiftHistoryEntry>()
    for (const entry of loadShiftHistory()) {
      if (entry?.id) byId.set(entry.id, entry)
    }
    let added = 0
    for (const entry of entries) {
      if (!entry?.id) continue
      if (!byId.has(entry.id)) added += 1
      byId.set(entry.id, entry)
    }
    const next = [...byId.values()]
      .sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)))
      .slice(0, POS_SHIFT_HISTORY_RETENTION)
    localStorage.setItem(POS_SHIFT_HISTORY_KEY, JSON.stringify(next))
    return added
  } catch {
    return 0
  }
}

export function expectedShiftCash(
  shift: PosShiftRecord,
  movements: { kind: "cash-in" | "cash-out"; amount: number; shiftId: string }[] = [],
): number {
  // modal + tunai − retur/refund tunai + kas masuk − kas keluar (E12)
  let total =
    shift.openingCash +
    shift.cashSalesTotal -
    (shift.cashRefundTotal ?? 0) +
    (shift.priorCashIn ?? 0) -
    (shift.priorCashOut ?? 0)
  for (const m of movements) {
    if (m.shiftId !== shift.id) continue
    total += m.kind === "cash-in" ? m.amount : -m.amount
  }
  return total
}
