/**
 * Kirim ulang transaksi dari jurnal "sent" setelah failover (ADR-012 + ADR-017). Fungsi murni, tanpa efek samping.
 *
 * Alur: (1) pilih item sent yang masih dalam retensi → (2) tanya master id mana yang belum ada
 * (`POST /pos/records/missing`) → (3) item yang hilang dikembalikan ke antrean dan dikirim lewat jalur
 * antrean biasa (idempoten per id di server). Item sent yang lebih tua dari retensi tidak diperiksa.
 */
import { OUTBOX_SENT_RETENTION_MS } from "@/lib/pos-outbox-store"

/** Bentuk minimal item antrean yang dibutuhkan (struktur `OutboxItem` di pos-master-sync). */
export type ResendPayload =
  | { kind: "sale"; sale: { id: string } }
  | { kind: "sale-status"; saleId: string; status: string }
  | { kind: "sale-return"; saleId: string; payload: { id: string } }
  | { kind: "cash-movement"; movement: { id: string } }
  | { kind: "shift-open"; shift: { id: string } }
  | { kind: "shift-close"; shiftId: string }

export type SentRecordLike<P extends ResendPayload = ResendPayload> = {
  key: string
  entry: { opId: string; seq: number; kind: string; sentAt?: string; payload: P }
}

/** Isi permintaan `POST /pos/records/missing` dan bentuk balasannya (daftar id yang belum ada di master). */
export type MissingQuery = {
  sales: string[]
  returns: string[]
  cashMovements: string[]
  shifts: string[]
  saleStatuses: string[]
  closedShifts: string[]
}

export const EMPTY_MISSING_QUERY: MissingQuery = Object.freeze({
  sales: [],
  returns: [],
  cashMovements: [],
  shifts: [],
  saleStatuses: [],
  closedShifts: [],
}) as MissingQuery

/** Id per permintaan; harus ≤ batas server (`MISSING_CHECK_MAX_IDS` = 1000). */
export const MISSING_CHECK_CHUNK = 500

const QUERY_FIELDS = ["sales", "returns", "cashMovements", "shifts", "saleStatuses", "closedShifts"] as const

/** Item sent yang boleh diperiksa: `sentAt` valid dan tidak lebih tua dari retensi. Urut sesuai antrean (seq). */
export function eligibleSentRecords<R extends SentRecordLike>(
  records: R[],
  now: number,
  windowMs: number = OUTBOX_SENT_RETENTION_MS,
): R[] {
  return records
    .filter((record) => {
      const at = Date.parse(record.entry.sentAt ?? "")
      return Number.isFinite(at) && now - at <= windowMs
    })
    .sort((a, b) => a.entry.seq - b.entry.seq || (a.key < b.key ? -1 : 1))
}

/** Id yang dicek untuk satu item (nama kolom permintaan + id). */
function queryTarget(payload: ResendPayload): { field: (typeof QUERY_FIELDS)[number]; id: string } | null {
  switch (payload.kind) {
    case "sale":
      return { field: "sales", id: payload.sale.id }
    case "sale-status":
      return { field: "saleStatuses", id: payload.saleId }
    case "sale-return":
      return { field: "returns", id: payload.payload.id }
    case "cash-movement":
      return { field: "cashMovements", id: payload.movement.id }
    case "shift-open":
      return { field: "shifts", id: payload.shift.id }
    case "shift-close":
      return { field: "closedShifts", id: payload.shiftId }
    default:
      return null
  }
}

export function buildMissingQuery(records: SentRecordLike[]): MissingQuery {
  const sets = Object.fromEntries(QUERY_FIELDS.map((field) => [field, new Set<string>()])) as Record<(typeof QUERY_FIELDS)[number], Set<string>>
  for (const record of records) {
    const target = queryTarget(record.entry.payload)
    if (target && target.id) sets[target.field].add(target.id)
  }
  return Object.fromEntries(QUERY_FIELDS.map((field) => [field, [...sets[field]]])) as MissingQuery
}

/** Pecah permintaan besar menjadi beberapa permintaan ≤ `size` id. Permintaan kosong → daftar kosong. */
export function chunkMissingQuery(query: MissingQuery, size: number = MISSING_CHECK_CHUNK): MissingQuery[] {
  const chunks: MissingQuery[] = []
  let current: MissingQuery = emptyQuery()
  let count = 0
  for (const field of QUERY_FIELDS) {
    for (const id of query[field]) {
      if (count >= size) {
        chunks.push(current)
        current = emptyQuery()
        count = 0
      }
      current[field].push(id)
      count += 1
    }
  }
  if (count > 0) chunks.push(current)
  return chunks
}

function emptyQuery(): MissingQuery {
  return { sales: [], returns: [], cashMovements: [], shifts: [], saleStatuses: [], closedShifts: [] }
}

/** Gabungkan balasan master dari beberapa permintaan; balasan yang tidak berbentuk benar diabaikan (dianggap kosong). */
export function mergeMissingResults(results: Array<Partial<Record<string, unknown>> | null | undefined>): MissingQuery {
  const merged = emptyQuery()
  for (const result of results) {
    if (!result || typeof result !== "object") continue
    for (const field of QUERY_FIELDS) {
      const list = result[field]
      if (!Array.isArray(list)) continue
      for (const id of list) if (typeof id === "string" && !merged[field].includes(id)) merged[field].push(id)
    }
  }
  return merged
}

/** Item sent yang id-nya dilaporkan hilang oleh master, berurutan sesuai antrean asal. */
export function selectMissingRecords<R extends SentRecordLike>(records: R[], missing: MissingQuery): R[] {
  const lookup = Object.fromEntries(QUERY_FIELDS.map((field) => [field, new Set(missing[field] ?? [])])) as Record<(typeof QUERY_FIELDS)[number], Set<string>>
  return records
    .filter((record) => {
      const target = queryTarget(record.entry.payload)
      return target !== null && lookup[target.field].has(target.id)
    })
    .sort((a, b) => a.entry.seq - b.entry.seq || (a.key < b.key ? -1 : 1))
}

export type ResendPlan<R extends SentRecordLike = SentRecordLike> = {
  /** Item sent yang diperiksa (dalam retensi). */
  checked: number
  /** Item sent yang dilewati karena lebih tua dari retensi / tanpa `sentAt`. */
  skippedOld: number
  /** Item yang belum ada di master → akan dikirim ulang. */
  toResend: R[]
}

export function planFailoverResend<R extends SentRecordLike>(sent: R[], missing: MissingQuery, now: number, windowMs?: number): ResendPlan<R> {
  const eligible = eligibleSentRecords(sent, now, windowMs)
  return { checked: eligible.length, skippedOld: sent.length - eligible.length, toResend: selectMissingRecords(eligible, missing) }
}

const KIND_LABEL: Record<string, string> = {
  sale: "nota",
  "sale-status": "perubahan status nota",
  "sale-return": "retur",
  "cash-movement": "kas masuk/keluar",
  "shift-open": "buka shift",
  "shift-close": "tutup shift",
}

/** Ringkasan Bahasa Indonesia, mis. "3 nota, 1 retur". */
export function describeResendCount(records: SentRecordLike[]): string {
  const counts = new Map<string, number>()
  for (const record of records) counts.set(record.entry.payload.kind, (counts.get(record.entry.payload.kind) ?? 0) + 1)
  if (counts.size === 0) return "tidak ada"
  return [...counts].map(([kind, n]) => `${n} ${KIND_LABEL[kind] ?? kind}`).join(", ")
}
