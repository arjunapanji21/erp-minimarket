/**
 * Pemeriksaan ledger kasir (nomor struk, antrean, selisih master) tanpa SQL.
 * Dipakai Cek & Perbaiki dan gerbang tutup shift. Murni agar bisa dites di Node.
 */

/** Kunci yang sumber kebenarannya SQLite `client-store.db`, bukan localStorage. */
export const POS_LEDGER_KEYS = [
  "starter.pos.sales",
  "starter.pos.master-outbox",
  "starter.pos.master-outbox-dead",
  "starter.pos.sale-sequence",
  "starter.pos.register-code",
  "starter.pos.outbox-close-exceptions",
] as const

export type PosLedgerKey = (typeof POS_LEDGER_KEYS)[number]

/**
 * Jurnal antrean kirim (satu kunci per item, lihat pos-outbox-store.ts) ikut diperlakukan sebagai ledger:
 * shadow localStorage + fsync SQLite, tidak pernah dipindah ke IndexedDB. (Salinan literal agar berkas ini
 * tetap murni; `pos-outbox-journal-self-check` memastikan sama dengan pos-outbox-store.)
 */
export const POS_OUTBOX_JOURNAL_PREFIXES = [
  "starter.pos.outbox.item.",
  "starter.pos.outbox.dead.",
  "starter.pos.outbox.sent.",
] as const

const LEDGER_KEY_SET = new Set<string>(POS_LEDGER_KEYS)

export function isPosOutboxJournalKey(key: string): boolean {
  return POS_OUTBOX_JOURNAL_PREFIXES.some((prefix) => key.startsWith(prefix))
}

export function isPosLedgerKey(key: string): boolean {
  return LEDGER_KEY_SET.has(key) || isPosOutboxJournalKey(key)
}

/**
 * Shadow localStorage menang bila isinya beda dari disk (tulisan yang belum
 * ter-commit saat proses mati). Kunci shadow selalu dihapus setelah diserap.
 */
export function ledgerShadowPlan(
  disk: ReadonlyMap<string, string>,
  shadow: ReadonlyMap<string, string>,
): { write: Array<[string, string]>; drop: string[] } {
  const write: Array<[string, string]> = []
  const drop: string[] = []
  const keys = [...POS_LEDGER_KEYS, ...[...shadow.keys()].filter(isPosOutboxJournalKey).sort()]
  for (const key of keys) {
    if (!shadow.has(key)) continue
    drop.push(key)
    const next = shadow.get(key) as string
    if (disk.get(key) !== next) write.push([key, next])
  }
  return { write, drop }
}

export type SaleNoRef = { saleNo: string; registerCode: string }

export type SaleNoDuplicate = { registerCode: string; saleNo: string; count: number }
export type SaleNoGap = { registerCode: string; day: string; missing: number[] }

const SALE_NO_RE = /^TRX-[A-Z0-9]+-(\d{8})-(\d+)$/i

/** Duplikat saleNo per register, dan celah di antara nomor yang pernah terbit. */
export function auditSaleNumbers(sales: SaleNoRef[]): { duplicates: SaleNoDuplicate[]; gaps: SaleNoGap[] } {
  const counts = new Map<string, SaleNoDuplicate>()
  const seqs = new Map<string, { registerCode: string; day: string; seen: Set<number> }>()
  for (const sale of sales) {
    const saleNo = sale.saleNo?.trim()
    if (!saleNo) continue
    const registerCode = (sale.registerCode || "").trim().toUpperCase() || "-"
    const countKey = `${registerCode}|${saleNo.toUpperCase()}`
    const prev = counts.get(countKey)
    if (prev) prev.count += 1
    else counts.set(countKey, { registerCode, saleNo, count: 1 })
    const match = SALE_NO_RE.exec(saleNo)
    if (!match) continue
    const day = match[1] ?? ""
    const seq = Number(match[2])
    if (!day || !Number.isFinite(seq)) continue
    const groupKey = `${registerCode}|${day}`
    const group = seqs.get(groupKey) ?? { registerCode, day, seen: new Set<number>() }
    group.seen.add(seq)
    seqs.set(groupKey, group)
  }
  const duplicates = [...counts.values()].filter((row) => row.count > 1)
  const gaps: SaleNoGap[] = []
  for (const group of seqs.values()) {
    const ordered = [...group.seen].sort((a, b) => a - b)
    if (ordered.length < 2) continue
    const missing: number[] = []
    const last = ordered[ordered.length - 1] ?? 0
    const have = group.seen
    for (let n = ordered[0] ?? 1; n <= last; n += 1) {
      if (!have.has(n)) missing.push(n)
      if (missing.length >= 20) break
    }
    if (missing.length > 0) gaps.push({ registerCode: group.registerCode, day: group.day, missing })
  }
  return { duplicates, gaps }
}

export type LedgerSale = {
  status: string
  total: number
  returnedAmount?: number
  registerCode?: string
}

/** Nota non-void. Nominal = total − retur, supaya setara dengan digest master. */
export function ledgerTotals(sales: LedgerSale[], registerCode?: string): { count: number; nominal: number } {
  const register = registerCode?.trim().toUpperCase()
  let count = 0
  let nominal = 0
  for (const sale of sales) {
    if (register && (sale.registerCode ?? "").trim().toUpperCase() !== register) continue
    if (sale.status === "voided") continue
    count += 1
    const returned = Number(sale.returnedAmount ?? 0)
    const total = Number(sale.total ?? 0)
    if (Number.isFinite(total)) nominal += total - (Number.isFinite(returned) ? returned : 0)
  }
  return { count, nominal }
}

export const OUTBOX_STALE_MS = 2 * 60 * 1000

export function staleOutboxCount(times: Array<string | null | undefined>, now: number, staleMs = OUTBOX_STALE_MS): number {
  let stale = 0
  for (const time of times) {
    const at = Date.parse(time ?? "")
    if (Number.isFinite(at) && now - at >= staleMs) stale += 1
  }
  return stale
}

export function shiftCloseBlockedByOutbox(pending: number, dead: number): boolean {
  return pending > 0 || dead > 0
}

export type OutboxCloseException = {
  id: string
  at: string
  shiftId: string
  pending: number
  dead: number
  approverUsername: string
  reason: string
}

const CLOSE_EXCEPTIONS_KEY = "starter.pos.outbox-close-exceptions"

export function recordOutboxCloseException(entry: OutboxCloseException): void {
  let prev: OutboxCloseException[] = []
  try {
    const parsed = JSON.parse(localStorage.getItem(CLOSE_EXCEPTIONS_KEY) ?? "[]") as OutboxCloseException[]
    if (Array.isArray(parsed)) prev = parsed
  } catch {
    prev = []
  }
  localStorage.setItem(CLOSE_EXCEPTIONS_KEY, JSON.stringify([entry, ...prev].slice(0, 200)))
}

export type PosLedgerReport = {
  duplicates: number
  gaps: number
  duplicateSample: string
  gapSample: string
  stalePending: number
  dead: number
  pending: number
  localCount: number
  localNominal: number
  masterCount: number | null
  masterNominal: number | null
  masterPartial: boolean
  /** Why queued items are not reaching the master (pos-outbox-failure-log), if known. */
  failureText?: string | null
}

export type LedgerFix = { action: string; label: string; needsPin: boolean }

/** Teks langkah Cek & Perbaiki. Tidak ada SQL — hanya aksi kirim ulang. */
export function describePosLedger(report: PosLedgerReport): {
  status: "ok" | "warn"
  message: string
  fix: LedgerFix | null
} {
  const parts: string[] = []
  let fix: LedgerFix | null = null
  const replay: LedgerFix = { action: "replay-ledger", label: "Kirim nota yang tertinggal", needsPin: false }
  if (report.pending > 0) {
    parts.push(`${report.pending} nota belum ke master`)
    fix = replay
  }
  if (report.stalePending > 0) {
    parts.push(`${report.stalePending} nota tertahan lebih dari 2 menit`)
    fix = replay
  }
  if (report.dead > 0) {
    parts.push(`${report.dead} nota ditolak master dan masih di antrean gagal`)
    fix = { action: "replay-ledger", label: "Kirim ulang nota gagal", needsPin: false }
  }
  if (report.duplicates > 0) {
    parts.push(`nomor struk ganda di register ini: ${report.duplicateSample || report.duplicates}`)
  }
  if (report.gaps > 0) {
    parts.push(`ada celah nomor struk (boleh terjadi bila nota batal sebelum bayar): ${report.gapSample || report.gaps}`)
  }
  if (report.masterCount != null && !report.masterPartial && report.localCount > report.masterCount) {
    parts.push(`kasir punya ${report.localCount} nota, master ${report.masterCount} untuk register ini`)
    fix = replay
  }
  if (
    report.masterNominal != null &&
    !report.masterPartial &&
    report.localNominal > report.masterNominal + 1
  ) {
    const delta = Math.round(report.localNominal - report.masterNominal)
    parts.push(`nominal kasir lebih besar dari master (selisih ${delta})`)
    fix = replay
  }
  if (parts.length === 0) {
    const partial = report.masterPartial ? " Ringkasan master dipotong karena data sangat besar." : ""
    return {
      status: "ok",
      message: `Nomor struk rapi. Tidak ada nota lokal yang belum masuk master.${partial}`,
      fix: null,
    }
  }
  if (report.pending > 0 || report.stalePending > 0) {
    parts.push(
      report.failureText ||
        "Alasan kiriman gagal belum tercatat — tekan perbaikan di bawah untuk mencoba kirim dan mencatat alasannya",
    )
  }
  return { status: "warn", message: `${parts.join(". ")}.`, fix }
}
