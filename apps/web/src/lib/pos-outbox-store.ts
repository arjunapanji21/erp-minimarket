/**
 * Jurnal antrean kirim POS — satu entri per kunci penyimpanan (bukan satu array besar).
 *
 * - `starter.pos.outbox.item.<seq15>.<rand>`: menunggu dikirim ke master.
 * - `starter.pos.outbox.dead.<…>`: ditolak permanen (tetap disimpan, tidak dibuang diam-diam).
 * - `starter.pos.outbox.sent.<…>`: sudah diterima master; disimpan 7 hari (bahan pemulihan failover).
 *
 * Dua tab/jendela yang menulis bersamaan tidak saling menimpa karena masing-masing menulis kuncinya sendiri.
 * `append` membaca ulang hasil tulis: bila gagal (kuota penuh) → `OutboxWriteError`, dan transaksi TIDAK
 * dianggap selesai. Murni terhadap `KvStore` agar bisa dites di Node.
 */

export const OUTBOX_ITEM_PREFIX = "starter.pos.outbox.item."
export const OUTBOX_DEAD_PREFIX = "starter.pos.outbox.dead."
export const OUTBOX_SENT_PREFIX = "starter.pos.outbox.sent."
export const OUTBOX_JOURNAL_PREFIXES = [OUTBOX_ITEM_PREFIX, OUTBOX_DEAD_PREFIX, OUTBOX_SENT_PREFIX] as const

/** Lama jurnal "sent" dipertahankan. */
export const OUTBOX_SENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
export const OUTBOX_SCHEMA = 2

export function isOutboxJournalKey(key: string): boolean {
  return OUTBOX_JOURNAL_PREFIXES.some((prefix) => key.startsWith(prefix))
}

export interface KvStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  /** Seluruh kunci berawalan `prefix`. */
  keys(prefix: string): string[]
}

/** Entri jurnal: `payload` = item antrean apa adanya. */
export type JournalEntry<T> = {
  schema: typeof OUTBOX_SCHEMA
  /** Kunci idempoten (id domain, atau kunci alami untuk status/tutup shift). */
  opId: string
  seq: number
  kind: string
  payload: T
  enqueuedAt: string
  attempts: number
  revivedAt?: string
  registerCode?: string
  /** Hanya `dead`. */
  failedAt?: string
  error?: string
  /** Hanya `sent`. */
  sentAt?: string
}

export type JournalRecord<T> = { key: string; entry: JournalEntry<T> }

/** Penyimpanan perangkat menolak tulisan (kuota penuh / tidak tersedia). Transaksi belum aman. */
export class OutboxWriteError extends Error {
  constructor(message = "Penyimpanan perangkat penuh atau tidak bisa ditulis") {
    super(message)
    this.name = "OutboxWriteError"
  }
}

export type JournalDeps<T> = {
  store: KvStore
  opIdOf: (payload: T) => string
  kindOf: (payload: T) => string
  now?: () => number
  random?: () => string
  registerCode?: () => string | undefined
}

export class OutboxJournal<T> {
  private readonly store: KvStore
  private readonly opIdOf: (payload: T) => string
  private readonly kindOf: (payload: T) => string
  private readonly now: () => number
  private readonly random: () => string
  private readonly registerCode: () => string | undefined
  private lastSeq = 0

  /** Kunci idempoten sebuah item. */
  opId(payload: T): string {
    return this.opIdOf(payload)
  }

  constructor(deps: JournalDeps<T>) {
    this.store = deps.store
    this.opIdOf = deps.opIdOf
    this.kindOf = deps.kindOf
    this.now = deps.now ?? Date.now
    this.random = deps.random ?? (() => Math.random().toString(36).slice(2, 8).padEnd(6, "0"))
    this.registerCode = deps.registerCode ?? (() => undefined)
  }

  private read(prefix: string): Array<JournalRecord<T>> {
    const out: Array<JournalRecord<T>> = []
    for (const key of this.store.keys(prefix).sort()) {
      const raw = this.store.getItem(key)
      if (!raw) continue
      try {
        const entry = JSON.parse(raw) as JournalEntry<T>
        if (entry && typeof entry === "object" && entry.payload && typeof entry.seq === "number") out.push({ key, entry })
      } catch {
        // Entri rusak: dibiarkan di tempatnya (tidak dihapus diam-diam), hanya dilewati.
      }
    }
    return out.sort((a, b) => a.entry.seq - b.entry.seq || (a.key < b.key ? -1 : 1))
  }

  listActive(): Array<JournalRecord<T>> {
    return this.read(OUTBOX_ITEM_PREFIX)
  }
  listDead(): Array<JournalRecord<T>> {
    return this.read(OUTBOX_DEAD_PREFIX)
  }
  listSent(): Array<JournalRecord<T>> {
    return this.read(OUTBOX_SENT_PREFIX)
  }

  private nextSeq(): number {
    // Monoton di satu tab; antar tab cukup stempel waktu (urutan dekat sama; sisanya diurut `orderOutboxForReplay`).
    const seq = Math.max(this.now(), this.lastSeq + 1)
    this.lastSeq = seq
    return seq
  }

  private newKey(prefix: string, seq: number): string {
    return `${prefix}${String(seq).padStart(15, "0")}.${this.random()}`
  }

  private writeVerified(key: string, entry: JournalEntry<T>): void {
    const raw = JSON.stringify(entry)
    try {
      this.store.setItem(key, raw)
    } catch {
      throw new OutboxWriteError()
    }
    if (this.store.getItem(key) !== raw) throw new OutboxWriteError("Penyimpanan perangkat tidak menyimpan tulisan terakhir")
  }

  /** Tulis dengan verifikasi; bila kuota penuh, buang jurnal "sent" tertua lalu coba sekali lagi. */
  private writeWithRelief(key: string, entry: JournalEntry<T>): void {
    try {
      this.writeVerified(key, entry)
    } catch (error) {
      if (!(error instanceof OutboxWriteError)) throw error
      const sent = this.listSent()
      if (sent.length === 0) throw error
      for (const record of sent.slice(0, Math.max(1, Math.ceil(sent.length / 2)))) this.store.removeItem(record.key)
      this.writeVerified(key, entry)
    }
  }

  /**
   * Tambah item ke antrean. Item dengan `opId` yang sama (masih aktif / sudah mati / sudah terkirim)
   * tidak digandakan: entri yang ada dikembalikan (idempoten).
   */
  append(payload: T, meta: { enqueuedAt?: string; attempts?: number; revivedAt?: string } = {}): JournalRecord<T> {
    const opId = this.opIdOf(payload)
    // Aktif atau sudah terkirim = sudah ditangani. Dead letter tidak ikut: pengiriman ulang disengaja boleh masuk lagi.
    const existing = this.findActive(opId) ?? this.listSent().find((r) => r.entry.opId === opId) ?? null
    if (existing) return existing
    const seq = this.nextSeq()
    const key = this.newKey(OUTBOX_ITEM_PREFIX, seq)
    const entry: JournalEntry<T> = {
      schema: OUTBOX_SCHEMA,
      opId,
      seq,
      kind: this.kindOf(payload),
      payload,
      enqueuedAt: meta.enqueuedAt ?? new Date(this.now()).toISOString(),
      attempts: meta.attempts ?? 0,
      ...(meta.revivedAt ? { revivedAt: meta.revivedAt } : {}),
      ...(this.registerCode() ? { registerCode: this.registerCode() } : {}),
    }
    this.writeWithRelief(key, entry)
    return { key, entry }
  }

  findByOpId(opId: string): JournalRecord<T> | null {
    for (const prefix of OUTBOX_JOURNAL_PREFIXES) {
      for (const record of this.read(prefix)) if (record.entry.opId === opId) return record
    }
    return null
  }

  findActive(opId: string): JournalRecord<T> | null {
    return this.listActive().find((r) => r.entry.opId === opId) ?? null
  }
  findDead(opId: string): JournalRecord<T> | null {
    return this.listDead().find((r) => r.entry.opId === opId) ?? null
  }

  /** Perbarui payload entri aktif (mis. id shift diganti) tanpa mengubah urutan. */
  update(record: JournalRecord<T>, payload: T): JournalRecord<T> {
    const entry: JournalEntry<T> = { ...record.entry, payload, opId: this.opIdOf(payload), kind: this.kindOf(payload) }
    this.writeVerified(record.key, entry)
    return { key: record.key, entry }
  }

  private move(record: JournalRecord<T>, prefix: string, patch: Partial<JournalEntry<T>>): JournalRecord<T> {
    const key = this.newKey(prefix, record.entry.seq)
    const entry: JournalEntry<T> = { ...record.entry, ...patch }
    // Tulis tujuan lebih dulu: bila gagal, entri asal tetap utuh (tidak ada saat tanpa salinan).
    this.writeVerified(key, entry)
    this.store.removeItem(record.key)
    return { key, entry }
  }

  /**
   * Item diterima master: pindah ke jurnal "sent". Jurnal ini hanya bahan pemulihan: bila ruang tidak cukup,
   * salinannya dilepas (master sudah menerima) — tidak boleh menahan antrean.
   */
  markSent(record: JournalRecord<T>): JournalRecord<T> {
    const patch = { sentAt: new Date(this.now()).toISOString() }
    try {
      return this.moveWithRelief(record, OUTBOX_SENT_PREFIX, patch)
    } catch (error) {
      if (!(error instanceof OutboxWriteError)) throw error
      this.store.removeItem(record.key)
      return { key: record.key, entry: { ...record.entry, ...patch } }
    }
  }

  private moveWithRelief(record: JournalRecord<T>, prefix: string, patch: Partial<JournalEntry<T>>): JournalRecord<T> {
    try {
      return this.move(record, prefix, patch)
    } catch (error) {
      if (!(error instanceof OutboxWriteError)) throw error
      const sent = this.listSent()
      if (sent.length === 0) throw error
      for (const old of sent.slice(0, Math.max(1, Math.ceil(sent.length / 2)))) this.store.removeItem(old.key)
      return this.move(record, prefix, patch)
    }
  }

  /**
   * Item "sent" dikembalikan ke antrean aktif (pemulihan failover: master baru belum punya item ini).
   * Tulis-dulu: entri aktif ditulis dan diverifikasi sebelum entri "sent" dilepas, jadi tidak pernah ada saat tanpa salinan.
   * `seq` asal dipertahankan agar urutan kirim tetap sama; `sentAt` dibuang (diisi lagi saat master menerima).
   */
  requeueSent(record: JournalRecord<T>): JournalRecord<T> {
    const { sentAt: _s, ...rest } = record.entry
    const entry: JournalEntry<T> = { ...rest, attempts: 0 }
    const key = this.newKey(OUTBOX_ITEM_PREFIX, record.entry.seq)
    this.writeVerified(key, entry)
    this.store.removeItem(record.key)
    return { key, entry }
  }

  /** Ditolak permanen: pindah ke dead letter (jangan hilang). */
  markDead(record: JournalRecord<T>, error: string, failedAt = new Date(this.now()).toISOString()): JournalRecord<T> {
    return this.moveWithRelief(record, OUTBOX_DEAD_PREFIX, {
      failedAt,
      error: error.slice(0, 300),
      attempts: Math.max(1, (record.entry.attempts ?? 0) + 1),
    })
  }

  /** Dead letter dikembalikan ke antrean. */
  revive(record: JournalRecord<T>, revivedAt?: string): JournalRecord<T> {
    const { failedAt: _f, error: _e, ...rest } = record.entry
    const entry: JournalEntry<T> = { ...rest, ...(revivedAt ? { revivedAt } : {}) }
    const key = this.newKey(OUTBOX_ITEM_PREFIX, record.entry.seq)
    this.writeVerified(key, entry)
    this.store.removeItem(record.key)
    return { key, entry }
  }

  /** Hapus entri dari jurnal mana pun (item yang gagal dikirim tetapi ditolak saat pengguna masih menunggu). */
  remove(record: JournalRecord<T>): void {
    this.store.removeItem(record.key)
  }

  /** Buang jurnal "sent" lebih tua dari retensi. */
  pruneSent(now: number = this.now(), retentionMs: number = OUTBOX_SENT_RETENTION_MS): number {
    let removed = 0
    for (const record of this.listSent()) {
      const at = Date.parse(record.entry.sentAt ?? "")
      if (Number.isFinite(at) && now - at > retentionMs) {
        this.store.removeItem(record.key)
        removed += 1
      }
    }
    return removed
  }
}

/** Salin antrean/dead-letter lama (array tunggal) ke jurnal. Aman diulang: `opId` yang sudah ada dilewati. */
export function migrateLegacyArrays<T>(
  journal: OutboxJournal<T>,
  store: KvStore,
  legacy: { outboxKey: string; deadKey: string },
  opts: { stamp?: () => string } = {},
): { migratedActive: number; migratedDead: number; skipped: number; removedLegacy: boolean } {
  let migratedActive = 0
  let migratedDead = 0
  let skipped = 0
  const parse = (key: string): T[] | null => {
    const raw = store.getItem(key)
    if (raw === null) return []
    try {
      const parsed = JSON.parse(raw) as unknown
      return Array.isArray(parsed) ? (parsed as T[]) : []
    } catch {
      return null
    }
  }
  const active = parse(legacy.outboxKey)
  const dead = parse(legacy.deadKey)
  // Format lama tidak terbaca: jangan dihapus (biarkan untuk pemeriksaan manual).
  if (active === null || dead === null) return { migratedActive, migratedDead, skipped, removedLegacy: false }
  for (const item of active) {
    if (journal.findByOpId(journal.opId(item))) {
      skipped += 1
      continue
    }
    journal.append(item, { enqueuedAt: (item as { enqueuedAt?: string }).enqueuedAt, revivedAt: (item as { revivedAt?: string }).revivedAt })
    migratedActive += 1
  }
  for (const raw of dead) {
    const { failedAt, error, attempts: _attempts, ...item } = raw as T & { failedAt?: string; error?: string; attempts?: number }
    const payload = item as unknown as T
    if (journal.findByOpId(journal.opId(payload))) {
      skipped += 1
      continue
    }
    const record = journal.append(payload, { enqueuedAt: (payload as { enqueuedAt?: string }).enqueuedAt })
    journal.markDead(record, error ?? "ditolak (dimigrasikan)", failedAt ?? opts.stamp?.())
    migratedDead += 1
  }
  // Verifikasi seluruhnya sudah ada di jurnal sebelum kunci lama dihapus.
  const missing = [...active, ...dead.map(stripDeadMeta)].filter((item) => !journal.findByOpId(journal.opId(item as T)))
  if (missing.length > 0) return { migratedActive, migratedDead, skipped, removedLegacy: false }
  store.removeItem(legacy.outboxKey)
  store.removeItem(legacy.deadKey)
  return { migratedActive, migratedDead, skipped, removedLegacy: true }
}

function stripDeadMeta<T>(raw: T): T {
  const { failedAt: _f, error: _e, attempts: _a, ...item } = raw as T & { failedAt?: string; error?: string; attempts?: number }
  return item as unknown as T
}
