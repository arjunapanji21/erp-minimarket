import {
  mergePosSalesFromMaster,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"
import {
  clearLanDeviceCredentials,
  ensureLanDeviceToken,
  isLanSlaveDevice,
  loadLanDeviceToken,
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
} from "@/lib/lan-role-store"

/**
 * Dorongan data POS ke NestJS+SQLite (master lokal atau master jarak jauh).
 *
 * Lokal tetap sumber operasional perangkat (offline-first): penjualan dan
 * shift ditulis lokal dulu, lalu dimasukkan outbox dan didorong ke API
 * (loopback master / IP slave). Kegagalan jaringan tidak menggagalkan
 * transaksi — antrean dicoba lagi pada penjualan berikutnya atau saat POS dibuka.
 */

const OUTBOX_KEY = "starter.pos.master-outbox"
const OUTBOX_DEAD_KEY = "starter.pos.master-outbox-dead"
export const POS_OUTBOX_EVENT = "starter:pos-outbox"

type OutboxItem =
  | { kind: "sale"; sale: PosSaleRecord }
  | {
      kind: "sale-status"
      saleId: string
      status: "refunded" | "voided"
      approvalId?: string
    }
  | { kind: "shift-open"; shift: { id: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number } }
  | {
      kind: "shift-close"
      shiftId: string
      countedCash: number | null
      expectedCash: number
      variance: number | null
      closedByUsername?: string
      forceClose?: boolean
      forceClosePin?: string
    }

type DeadLetterItem = OutboxItem & { failedAt: string; error: string; attempts: number }

function apiUrl(): string | null {
  return resolveLanApiBaseUrl()
}

/** Master maupun slave mendorong ke API bila URL tersedia (master = loopback SQLite). */
export function posMasterEnabled(): boolean {
  return apiUrl() !== null
}

function loadOutbox(): OutboxItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]") as OutboxItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function emitOutboxChanged(): void {
  try {
    window.dispatchEvent(new Event(POS_OUTBOX_EVENT))
  } catch {
    /* ignore */
  }
}

function saveOutbox(items: OutboxItem[]): void {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items))
    emitOutboxChanged()
  } catch {
    // storage unavailable
  }
}

function loadDeadLetters(): DeadLetterItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_DEAD_KEY) ?? "[]") as DeadLetterItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveDeadLetters(items: DeadLetterItem[]): void {
  try {
    localStorage.setItem(OUTBOX_DEAD_KEY, JSON.stringify(items.slice(0, 50)))
    emitOutboxChanged()
  } catch {
    /* ignore */
  }
}

function pushDeadLetter(item: OutboxItem, error: string): void {
  const entry: DeadLetterItem = {
    ...item,
    failedAt: new Date().toISOString(),
    error: error.slice(0, 300),
    attempts: 1,
  }
  saveDeadLetters([entry, ...loadDeadLetters()])
}

/** Konflik permanen (4xx selain 401/408/429) → dead-letter; 401 = re-pair (B18). */
function isPermanentFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  const match = /HTTP (\d{3})/.exec(msg)
  if (!match) return false
  const code = Number(match[1])
  return code >= 400 && code < 500 && code !== 401 && code !== 408 && code !== 429
}

function isUnauthorizedFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return /HTTP 401\b/.test(msg)
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "content-type": "application/json" }
  const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
  if (token) headers["x-device-token"] = token
  return headers
}

async function post(path: string, body: unknown): Promise<void> {
  const base = apiUrl()
  if (!base) return
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: await authHeaders(),
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Master menolak ${path}: HTTP ${res.status}`)
}

let flushing = false

export async function flushPosOutbox(): Promise<void> {
  if (!posMasterEnabled() || flushing) return
  flushing = true
  let inventoryTouched = false
  try {
    await ensureLanDeviceToken()
    const queue = loadOutbox()
    const remaining: OutboxItem[] = []
    let blocked = false
    for (const item of queue) {
      if (blocked) {
        remaining.push(item)
        continue
      }
      try {
        if (item.kind === "sale") {
          await post("/pos/sales", item.sale)
          inventoryTouched = true
        } else if (item.kind === "sale-status") {
          await post(`/pos/sales/${encodeURIComponent(item.saleId)}/status`, {
            status: item.status,
            ...(item.approvalId ? { approvalId: item.approvalId } : {}),
          })
          inventoryTouched = true
        } else if (item.kind === "shift-open") {
          await post("/pos/shifts/open", item.shift)
        } else {
          await post(`/pos/shifts/${encodeURIComponent(item.shiftId)}/close`, {
            countedCash: item.countedCash,
            expectedCash: item.expectedCash,
            variance: item.variance,
            closedByUsername: item.closedByUsername,
            forceClose: item.forceClose,
            forceClosePin: item.forceClosePin,
          })
        }
      } catch (error) {
        if (isUnauthorizedFailure(error)) {
          // Token dicabut / invalid — jangan dead-letter; wajib pair ulang.
          clearLanDeviceCredentials()
          blocked = true
          remaining.push(item)
          try {
            window.dispatchEvent(
              new CustomEvent(POS_OUTBOX_EVENT, { detail: { reason: "re-pair" } }),
            )
          } catch {
            /* ignore */
          }
          continue
        }
        if (isPermanentFailure(error)) {
          pushDeadLetter(item, error instanceof Error ? error.message : String(error))
          // Skip item bermasalah — jangan blok seluruh antrean.
          continue
        }
        blocked = true
        remaining.push(item)
      }
    }
    saveOutbox(remaining)
    // SoT stok di Nest — tarik ulang inventory agar qty master menang (hindari drift multi-kasir).
    if (inventoryTouched) {
      try {
        const { hydrateBusinessCollection } = await import("@/lib/business-collections")
        await hydrateBusinessCollection("inventory")
        window.dispatchEvent(new Event("starter:inventory-updated"))
      } catch {
        /* hydrate best-effort */
      }
    }
    await hydratePosSalesFromMaster()
  } finally {
    flushing = false
  }
}

function coercePosSale(raw: Record<string, unknown>): PosSaleRecord | null {
  if (!raw || typeof raw.id !== "string" || typeof raw.saleNo !== "string") return null
  return {
    id: raw.id,
    saleNo: raw.saleNo,
    registerCode: String(raw.registerCode ?? "RLOC"),
    shiftId: (raw.shiftId as string | null) ?? null,
    cashierUsername: String(raw.cashierUsername ?? ""),
    cashierName: String(raw.cashierName ?? ""),
    completedAt: String(raw.completedAt ?? raw.serverReceivedAt ?? new Date().toISOString()),
    lines: Array.isArray(raw.lines) ? (raw.lines as PosSaleRecord["lines"]) : [],
    itemCount: Number(raw.itemCount ?? 0),
    subtotal: Number(raw.subtotal ?? 0),
    discount: Number(raw.discount ?? 0),
    tax: Number(raw.tax ?? 0),
    total: Number(raw.total ?? 0),
    paymentMethod: String(raw.paymentMethod ?? "cash"),
    tendered: Number(raw.tendered ?? 0),
    change: Number(raw.change ?? 0),
    paymentReference: (raw.paymentReference as string | null) ?? null,
    status: (raw.status as PosSaleRecord["status"]) || "completed",
    promoId: (raw.promoId as string | null | undefined) ?? null,
    promoCode: (raw.promoCode as string | null | undefined) ?? null,
    promoName: (raw.promoName as string | null | undefined) ?? null,
    promoDiscount: Number(raw.promoDiscount ?? 0) || undefined,
    memberId: (raw.memberId as string | null | undefined) ?? null,
    memberName: (raw.memberName as string | null | undefined) ?? null,
    memberCode: (raw.memberCode as string | null | undefined) ?? null,
    memberTier: (raw.memberTier as string | null | undefined) ?? null,
    pointsEarned: Number(raw.pointsEarned ?? 0) || undefined,
    pointsRedeemed: Number(raw.pointsRedeemed ?? 0) || undefined,
    pointsRedeemValue: Number(raw.pointsRedeemValue ?? 0) || undefined,
    issuedVoucherCode: (raw.issuedVoucherCode as string | null | undefined) ?? null,
    issuedVoucherExpiresAt: (raw.issuedVoucherExpiresAt as string | null | undefined) ?? null,
  }
}

/** Tarik semua penjualan dari Nest agar dashboard master melihat penjualan slave. */
export async function hydratePosSalesFromMaster(): Promise<number> {
  const base = apiUrl()
  if (!base) return 0
  try {
    await ensureLanDeviceToken()
    const res = await fetch(`${base}/pos/sales`, { headers: await authHeaders() })
    if (!res.ok) return 0
    const rows = (await res.json()) as Record<string, unknown>[]
    if (!Array.isArray(rows)) return 0
    const sales = rows.map(coercePosSale).filter((s): s is PosSaleRecord => Boolean(s))
    mergePosSalesFromMaster(sales)
    return sales.length
  } catch {
    return 0
  }
}

function enqueue(item: OutboxItem): void {
  if (!posMasterEnabled()) return
  saveOutbox([...loadOutbox(), item])
  void flushPosOutbox()
}

export type MasterApprovalResult =
  | { status: "master"; approvalId: string; approverUsername: string }
  | { status: "disabled" }
  | { status: "rejected"; message: string }
  | { status: "unreachable" }

/**
 * Minta approval supervisor ke master. Hasil dibedakan agar pemanggil bisa
 * memutuskan: master menolak (berhenti) vs master tak terjangkau (jatuh ke
 * verifikasi lokal sebagai approval offline yang ditandai di audit).
 */
export async function verifyApprovalOnMaster(input: {
  action: string
  targetId: string
  approverUsername: string
  pin: string
  requestedByUsername: string
  reason?: string
}): Promise<MasterApprovalResult> {
  // Approval jarak jauh hanya relevan untuk slave; master verifikasi lokal.
  if (!isLanSlaveDevice() && resolveLanDeviceRole() === "master") {
    return { status: "disabled" }
  }
  const base = apiUrl()
  if (!base) return { status: "disabled" }
  let res: Response
  try {
    res = await fetch(`${base}/pos/approvals/verify`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(input),
    })
  } catch {
    return { status: "unreachable" }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    return { status: "rejected", message: text.slice(0, 200) || `HTTP ${res.status}` }
  }
  const data = (await res.json()) as { approvalId: string; approverUsername: string }
  return { status: "master", approvalId: data.approvalId, approverUsername: data.approverUsername }
}

/** Daftarkan/perbarui user POS (termasuk PIN) di master; false bila master tak terjangkau. */
export async function registerUserOnMaster(input: {
  username: string
  name: string
  role: string
  pin: string
}): Promise<boolean> {
  const base = apiUrl()
  if (!base) return false
  try {
    const res = await fetch(`${base}/pos/users`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(input),
    })
    return res.ok
  } catch {
    return false
  }
}

export function pushSaleToMaster(sale: PosSaleRecord): void {
  enqueue({ kind: "sale", sale })
}

export function pushSaleStatusToMaster(
  saleId: string,
  status: "refunded" | "voided",
  approvalId?: string,
): void {
  enqueue({ kind: "sale-status", saleId, status, approvalId })
}

export function pushShiftOpenToMaster(shift: Extract<OutboxItem, { kind: "shift-open" }>["shift"]): void {
  enqueue({ kind: "shift-open", shift })
}

export function pushShiftCloseToMaster(input: {
  shiftId: string
  countedCash: number | null
  expectedCash: number
  variance: number | null
  closedByUsername?: string
  forceClose?: boolean
  forceClosePin?: string
}): void {
  enqueue({ kind: "shift-close", ...input })
}

export function posOutboxPendingCount(): number {
  return loadOutbox().length
}

export function posOutboxDeadCount(): number {
  return loadDeadLetters().length
}

export function clearPosOutboxDeadLetters(): void {
  saveDeadLetters([])
}

export function retryPosOutboxFlush(): void {
  void flushPosOutbox()
}
