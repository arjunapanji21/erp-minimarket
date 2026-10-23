import type { PosSaleRecord } from "@/lib/pos-sales-store"
import { isLanSlaveDevice, resolveLanApiBaseUrl } from "@/lib/lan-role-store"

/**
 * Dorongan data POS ke master NestJS (mode LAN/hybrid).
 *
 * Lokal tetap sumber operasional perangkat (offline-first): penjualan dan
 * shift ditulis lokal dulu, lalu dimasukkan outbox dan didorong ke master
 * bila perangkat ini slave (IP master di Settings) atau `VITE_POS_API_URL`
 * diatur. Kegagalan jaringan tidak menggagalkan transaksi — antrean dicoba
 * lagi pada penjualan/shift berikutnya atau saat halaman POS dibuka.
 */

const OUTBOX_KEY = "starter.pos.master-outbox"

type OutboxItem =
  | { kind: "sale"; sale: PosSaleRecord }
  | { kind: "sale-status"; saleId: string; status: "refunded" | "voided" }
  | { kind: "shift-open"; shift: { id: string; registerCode: string; cashierUsername: string; cashierName: string; openingCash: number } }
  | { kind: "shift-close"; shiftId: string; countedCash: number | null; expectedCash: number; variance: number | null }

function apiUrl(): string | null {
  return resolveLanApiBaseUrl()
}

export function posMasterEnabled(): boolean {
  return isLanSlaveDevice() && apiUrl() !== null
}

function loadOutbox(): OutboxItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]") as OutboxItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveOutbox(items: OutboxItem[]): void {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items))
  } catch {
    // storage unavailable
  }
}

async function post(path: string, body: unknown): Promise<void> {
  const base = apiUrl()
  if (!base) return
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Master menolak ${path}: HTTP ${res.status}`)
}

let flushing = false

export async function flushPosOutbox(): Promise<void> {
  if (!posMasterEnabled() || flushing) return
  flushing = true
  try {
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
        } else if (item.kind === "sale-status") {
          await post(`/pos/sales/${encodeURIComponent(item.saleId)}/status`, { status: item.status })
        } else if (item.kind === "shift-open") {
          await post("/pos/shifts/open", item.shift)
        } else {
          await post(`/pos/shifts/${encodeURIComponent(item.shiftId)}/close`, {
            countedCash: item.countedCash,
            expectedCash: item.expectedCash,
            variance: item.variance,
          })
        }
      } catch {
        blocked = true
        remaining.push(item)
      }
    }
    saveOutbox(remaining)
  } finally {
    flushing = false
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
  const base = apiUrl()
  if (!base) return { status: "disabled" }
  let res: Response
  try {
    res = await fetch(`${base}/pos/approvals/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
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
      headers: { "content-type": "application/json" },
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

export function pushSaleStatusToMaster(saleId: string, status: "refunded" | "voided"): void {
  enqueue({ kind: "sale-status", saleId, status })
}

export function pushShiftOpenToMaster(shift: Extract<OutboxItem, { kind: "shift-open" }>["shift"]): void {
  enqueue({ kind: "shift-open", shift })
}

export function pushShiftCloseToMaster(input: { shiftId: string; countedCash: number | null; expectedCash: number; variance: number | null }): void {
  enqueue({ kind: "shift-close", ...input })
}
