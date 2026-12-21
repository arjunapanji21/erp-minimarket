/**
 * Desktop (Tauri, Retest 6): SEMUA kunci `starter.*` (kecuali branding/tema yang
 * dibaca skrip boot) disimpan di SQLite lokal `client-store.db` lewat perintah
 * Rust bertipe (`local_store_*`, WAL + synchronous=FULL). Ledger kasir (nota,
 * outbox, dead-letter, nomor struk) menulis shadow localStorage dulu lalu
 * commit SQLite; shadow dihapus setelah fsync dan diserap lagi bila proses mati
 * di antaranya. Migrasi sekali jalan memindahkan data lama dari IndexedDB +
 * localStorage tanpa kehilangan.
 * Browser (build web): tetap IndexedDB untuk kunci besar (fallback).
 *
 * Penyimpanan data besar di IndexedDB via antarmuka PersistentKvBackend (B31 — kuota localStorage WebView2 ±5 jt karakter).
 *
 * Katalog 20k item (±8,6 MB) + basis sync + riwayat tidak muat di localStorage;
 * dulu `setItem` gagal diam-diam sehingga perubahan hilang saat restart.
 * Modul ini:
 *  1. Saat boot (sebelum store mana pun dibaca) memuat semua kunci besar dari
 *     IndexedDB ke Map memori.
 *  2. Memindahkan sekali (migrasi) kunci besar yang masih ada di localStorage ke
 *     IndexedDB; salinan localStorage baru dihapus SETELAH transaksi IDB commit
 *     → tidak ada data hilang bila migrasi terputus.
 *  3. Menambal Storage.prototype get/set/removeItem untuk kunci besar sehingga
 *     kode store yang ada tetap sinkron (baca dari Map) dan tulisan ke IDB
 *     digabung (debounce singkat) + di-flush saat jendela disembunyikan/ditutup.
 * Bila IndexedDB tidak tersedia, tidak ada yang ditambal (perilaku lama).
 */

import { isCashierMidSale } from "@/lib/cashier-presence"
import { isPosLedgerKey, isPosOutboxJournalKey, ledgerShadowPlan, POS_LEDGER_KEYS } from "@/lib/pos-ledger-audit"

const DB_NAME = "lunakeras-store"
const STORE = "kv"
const FLUSH_DELAY_MS = 120
/** Nilai sebesar ini (karakter) otomatis dipindah ke IDB walau kuncinya belum terdaftar. */
const AUTO_MOVE_CHARS = 512 * 1024

/** Kunci yang selalu tinggal di IndexedDB (web fallback) / SQLite desktop. */
const BIG_EXACT = new Set([
  "starter.inventory",
  "starter.inventory.meta",
  "starter.inventory.movements",
  "starter.inventory.valuation",
  "starter.inventory.stock-taking",
  "starter.settings.audit-logs",
  "starter.pos.sales",
  "starter.pos.members",
  "starter.pos.promos",
  "starter.sales.customers",
  "starter.sales.leads",
  "starter.sales.quotations",
  "starter.sales.orders",
  "starter.sales.delivery-orders",
  "starter.procurement.vendors",
  "starter.procurement.gr",
  "starter.procurement.po",
  "starter.finance.gl",
  "starter.finance.cash-banks",
  "starter.finance.ap",
  "starter.finance.ar",
  "starter.employees",
  "starter.hr.attendance-leaves",
  "starter.hr.payroll",
  "starter.hr.performance",
  "starter.projects.timesheets",
  "starter.messages",
  "starter.notifications-inbox",
])
const BIG_PREFIXES = ["starter.bridge.base.", "starter.inventory.row."]

/** Kunci kecil yang wajib tetap di localStorage (tulis sinkron, dibaca sebelum boot). */
const NEVER_MOVE = new Set([
  "starter.pos.master-outbox",
  "starter.pos.master-outbox-dead",
  "starter.pos.sale-sequence",
  "starter.pos.register-code",
  "starter.auth.session",
])

/** Kunci kecil yang wajib tetap di localStorage — termasuk jurnal antrean POS (satu kunci per item). */
function neverMove(key: string): boolean {
  return NEVER_MOVE.has(key) || isPosOutboxJournalKey(key)
}

/**
 * Backend penyimpanan persisten untuk kunci besar. Sekarang IndexedDB; rencana
 * berikutnya: SQLite lokal via perintah Tauri (desktop) / expo-sqlite (mobile).
 * Cukup implementasikan antarmuka ini lalu oper ke `initBigStorage(backend)`.
 */
export interface PersistentKvBackend {
  readonly name: string
  /** Buka + baca semua pasangan kunci→nilai. */
  loadAll(): Promise<Map<string, string>>
  /** Tulis atomik (satu transaksi); `null` = hapus. */
  writeBatch(entries: Array<[string, string | null]>): Promise<void>
}

/** Dibaca skrip boot `public/*.js` sebelum aplikasi dimuat → tetap di localStorage. */
const LOCAL_ONLY = new Set(["starter.branding", "starter.theme-color"])
/** Ditulis ke disk seketika (tanpa debounce) di mode SQLite: outbox, nota, shift. */
const CRITICAL_PREFIXES = ["starter.pos."]
const MIGRATION_CHUNK = 200

type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>

function tauriInvoke(): TauriInvoke | null {
  if (typeof window === "undefined") return null
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } }).__TAURI_INTERNALS__
  return internals && typeof internals.invoke === "function" ? internals.invoke.bind(internals) : null
}

export type LocalStoreStatus = {
  path: string
  migratedFrom: string | null
  keys: number
  bytes: number
  journalMode: string
  synchronous: number
}

/** SQLite lokal via perintah Tauri bertipe (tanpa SQL mentah dari WebView). */
export class TauriSqliteKvBackend implements PersistentKvBackend {
  readonly name = "sqlite"
  private readonly invoke: TauriInvoke
  constructor(invoke: TauriInvoke) {
    this.invoke = invoke
  }
  async loadAll(): Promise<Map<string, string>> {
    const rows = (await this.invoke("local_store_load_all")) as Array<[string, string]>
    return new Map(rows)
  }

  /** Boot tanpa inventory.row.* (diisi chunked setelahnya agar cold start responsif). */
  async loadBootKeys(): Promise<Map<string, string>> {
    try {
      const rows = (await this.invoke("local_store_load_boot")) as Array<[string, string]>
      return new Map(rows)
    } catch {
      return this.loadAll()
    }
  }

  async loadKeyPrefix(prefix: string): Promise<Map<string, string>> {
    try {
      const rows = (await this.invoke("local_store_load_prefix", { prefix })) as Array<
        [string, string]
      >
      return new Map(rows)
    } catch {
      return new Map()
    }
  }
  async writeBatch(entries: Array<[string, string | null]>): Promise<void> {
    if (entries.length === 0) return
    await this.invoke("local_store_write_batch", {
      entries: entries.map(([key, value]) => ({ key, value })),
    })
  }
  status(): Promise<LocalStoreStatus> {
    return this.invoke("local_store_status") as Promise<LocalStoreStatus>
  }
  markMigrated(source: "indexeddb+localstorage" | "fresh"): Promise<void> {
    return this.invoke("local_store_mark_migrated", { source }) as Promise<void>
  }
}

let mode: "sqlite" | "indexeddb" | "none" = "none"

/** Salinan asli Storage, diisi saat patch dipasang. Dipakai shadow ledger sebelum fsync. */
let rawSetItem: (this: Storage, key: string, value: string) => void = Storage.prototype.setItem
let rawRemoveItem: (this: Storage, key: string) => void = Storage.prototype.removeItem

export function storageBackendName(): string {
  return mode
}

function isManagedSqliteKey(key: string): boolean {
  return key.startsWith("starter.") && !LOCAL_ONLY.has(key)
}

function isCritical(key: string): boolean {
  return CRITICAL_PREFIXES.some((p) => key.startsWith(p))
}

const mem = new Map<string, string>()
const dirty = new Map<string, string | null>()
let backend: PersistentKvBackend | null = null
let active = false
let flushTimer: ReturnType<typeof setTimeout> | null = null
let flushing: Promise<void> | null = null

export function isBigKey(key: string): boolean {
  if (mode === "sqlite") return isManagedSqliteKey(key)
  if (neverMove(key)) return false
  return BIG_EXACT.has(key) || BIG_PREFIXES.some((p) => key.startsWith(p)) || mem.has(key)
}

/** Kunci yang sedang disimpan di IndexedDB (untuk purge/backup). */
export function bigStorageKeys(): string[] {
  return [...mem.keys()]
}

export function bigStorageActive(): boolean {
  return active
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error("indexedDB blocked"))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB abort"))
  })
}

function readAll(database: IDBDatabase): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, string>()
    const tx = database.transaction(STORE, "readonly")
    const req = tx.objectStore(STORE).openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      if (typeof cursor.value === "string") out.set(String(cursor.key), cursor.value)
      cursor.continue()
    }
    tx.oncomplete = () => resolve(out)
    tx.onerror = () => reject(tx.error)
  })
}

/** Implementasi IndexedDB (default). */
export class IndexedDbKvBackend implements PersistentKvBackend {
  readonly name = "indexeddb"
  private db: IDBDatabase | null = null
  async loadAll(): Promise<Map<string, string>> {
    this.db = await openDb()
    return readAll(this.db)
  }
  async writeBatch(entries: Array<[string, string | null]>): Promise<void> {
    if (!this.db || entries.length === 0) return
    const tx = this.db.transaction(STORE, "readwrite")
    const store = tx.objectStore(STORE)
    for (const [key, value] of entries) {
      if (value === null) store.delete(key)
      else store.put(value, key)
    }
    await txDone(tx)
  }
}

async function writeEntries(entries: Array<[string, string | null]>): Promise<void> {
  if (!backend || entries.length === 0) return
  await backend.writeBatch(entries)
}

function takeDirty(include: (key: string) => boolean): Array<[string, string | null]> {
  const entries: Array<[string, string | null]> = []
  for (const [key, value] of dirty) {
    if (!include(key)) continue
    entries.push([key, value])
    dirty.delete(key)
  }
  return entries
}

function hasDirty(include: (key: string) => boolean): boolean {
  for (const key of dirty.keys()) if (include(key)) return true
  return false
}

/**
 * `critical` = hanya outbox/nota/shift. Tulisan itu tidak boleh menunggu
 * fsync dokumen besar (katalog/GR) yang sedang antri di sync.
 */
function flushScoped(scope: "critical" | "all"): Promise<void> {
  if (scope === "all" && flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  const include = scope === "critical" ? isCritical : () => true
  if (flushing) {
    return flushing.then(() => (hasDirty(include) ? flushScoped(scope) : undefined))
  }
  const entries = takeDirty(include)
  if (entries.length === 0) return Promise.resolve()
  flushing = writeEntries(entries)
    .then(() => {
      if (mode === "sqlite") clearCommittedLedgerShadows(entries)
    })
    .catch((error) => {
      for (const [k, v] of entries) if (!dirty.has(k)) dirty.set(k, v)
      console.warn("[big-storage] tulis gagal:", error)
      scheduleFlush(1000)
    })
    .finally(() => {
      flushing = null
    })
  return flushing
}

/** Hapus shadow localStorage setelah commit SQLite, kecuali ada tulisan lebih baru. */
function clearCommittedLedgerShadows(entries: Array<[string, string | null]>): void {
  for (const [key] of entries) {
    if (!isPosLedgerKey(key) || dirty.has(key)) continue
    try {
      rawRemoveItem.call(localStorage, key)
    } catch {
      /* shadow tersisa akan diserap boot berikutnya */
    }
  }
}

/** Tulis perubahan tertunda. `force` mengabaikan tunda transaksi kasir (tutup jendela). */
export function flushBigStorage(force = false): Promise<void> {
  if (!force && isCashierMidSale()) {
    scheduleFlush(FLUSH_DELAY_MS)
    return flushScoped("critical")
  }
  return flushScoped("all")
}

function scheduleFlush(delay = FLUSH_DELAY_MS) {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    if (isCashierMidSale()) {
      void flushScoped("critical").finally(() => scheduleFlush(FLUSH_DELAY_MS))
      return
    }
    void flushBigStorage()
  }, delay)
}

function markDirty(key: string, value: string | null) {
  dirty.set(key, value)
  if (mode === "sqlite" && isCritical(key)) {
    // Outbox/nota/shift: commit sendiri, jangan ikutkan blob katalog/GR.
    if (!criticalScheduled) {
      criticalScheduled = true
      queueMicrotask(() => {
        criticalScheduled = false
        void flushScoped("critical").catch(() => {
          /* penolak dibaca oleh flushCriticalStorage; antrean dicoba lagi */
        })
      })
    }
    return
  }
  scheduleFlush()
}
let criticalScheduled = false

/**
 * Tunggu sampai semua tulisan tertunda (termasuk outbox/nota) ter-commit ke disk.
 * Dipanggil POS setelah checkout sebelum menyatakan transaksi selesai.
 */
export async function flushCriticalStorage(): Promise<void> {
  if (!active) return
  await flushScoped("critical")
  if (hasDirty(isCritical)) await flushScoped("critical")
  if (hasDirty(isCritical)) {
    throw new Error("penyimpanan SQLite lokal gagal")
  }
}

let initPromise: Promise<boolean> | null = null

/**
 * Panggil sekali sebelum modul aplikasi dimuat (lihat main.tsx).
 * Mengembalikan true bila IndexedDB aktif.
 */
export function initBigStorage(custom?: PersistentKvBackend): Promise<boolean> {
  if (!initPromise) initPromise = doInit(custom)
  return initPromise
}

const INVENTORY_ROW_PREFIX = "starter.inventory.row."

async function fillMemChunked(
  entries: Iterable<[string, string]>,
  yieldEvery = 400,
): Promise<void> {
  let i = 0
  for (const [k, v] of entries) {
    mem.set(k, v)
    i += 1
    if (i % yieldEvery === 0) {
      await new Promise<void>((r) => setTimeout(r, 0))
    }
  }
}

async function initSqlite(invoke: TauriInvoke): Promise<boolean> {
  const sqlite = new TauriSqliteKvBackend(invoke)
  const status = await sqlite.status()
  const stored = await sqlite.loadAll()
  if (!status.migratedFrom) {
    // Migrasi sekali jalan: IndexedDB (lama) lalu localStorage (menang bila keduanya ada).
    const source = new Map<string, string>()
    let legacyIdb: IndexedDbKvBackend | null = null
    if (typeof indexedDB !== "undefined") {
      try {
        legacyIdb = new IndexedDbKvBackend()
        for (const [k, v] of await legacyIdb.loadAll()) if (isManagedSqliteKey(k)) source.set(k, v)
      } catch {
        legacyIdb = null
      }
    }
    const lsKeys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !isManagedSqliteKey(key)) continue
      const value = localStorage.getItem(key)
      if (value === null) continue
      source.set(key, value)
      lsKeys.push(key)
    }
    // Data yang sudah ada di SQLite (mis. migrasi sebelumnya terputus sebelum ditandai) tidak ditimpa.
    const pending = [...source.entries()].filter(([k]) => !stored.has(k))
    for (let i = 0; i < pending.length; i += MIGRATION_CHUNK) {
      await sqlite.writeBatch(pending.slice(i, i + MIGRATION_CHUNK))
    }
    const verify = await sqlite.loadAll()
    const missing = [...source.keys()].filter((k) => !verify.has(k))
    if (missing.length) throw new Error(`migrasi SQLite tidak lengkap (${missing.length} kunci)`)
    await sqlite.markMigrated(source.size ? "indexeddb+localstorage" : "fresh")
    await fillMemChunked(verify)
    // Ledger: shadow localStorage menang bila beda (tulisan terputus / data lama).
    await absorbLedgerShadows(sqlite)
    // Baru hapus salinan lama setelah SQLite terverifikasi.
    for (const k of lsKeys) localStorage.removeItem(k)
    if (legacyIdb && source.size) {
      try {
        await legacyIdb.writeBatch([...source.keys()].map((k) => [k, null]))
      } catch {
        /* salinan lama tidak mengganggu: SQLite sudah sumber data */
      }
    }
    if (source.size) console.info(`[storage] migrasi ${source.size} kunci → SQLite lokal`)
  } else {
    // Phase 3: muat kunci boot dulu (tanpa inventory.row.*), pasang patch, lalu
    // isi row katalog berchunk agar WebView tetap bernapas.
    const boot = await sqlite.loadBootKeys()
    await fillMemChunked(boot, 500)
    // Sisa tulisan localStorage dari versi lama (seharusnya tidak ada) ikut dipindah.
    const leftovers: Array<[string, string]> = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || !isManagedSqliteKey(key)) continue
      const value = localStorage.getItem(key)
      if (value !== null && !mem.has(key)) leftovers.push([key, value])
    }
    if (leftovers.length) {
      await sqlite.writeBatch(leftovers)
      for (const [k, v] of leftovers) {
        mem.set(k, v)
        localStorage.removeItem(k)
      }
    }
    await absorbLedgerShadows(sqlite)
    backend = sqlite
    mode = "sqlite"
    // Prefetch row inventori sebelum return — wajib agar loadInventoryRows sinkron aman.
    const rows = await sqlite.loadKeyPrefix(INVENTORY_ROW_PREFIX)
    if (rows.size === 0 && stored.size > boot.size) {
      // Fallback: binary lama tanpa perintah load_prefix — sisa kunci dari loadAll.
      for (const [k, v] of stored) {
        if (k.startsWith(INVENTORY_ROW_PREFIX) && !mem.has(k)) mem.set(k, v)
      }
    } else {
      await fillMemChunked(rows, 500)
    }
    return true
  }
  backend = sqlite
  mode = "sqlite"
  return true
}

async function doInit(custom?: PersistentKvBackend): Promise<boolean> {
  if (typeof localStorage === "undefined" || typeof Storage === "undefined") return false
  const invoke = custom ? null : tauriInvoke()
  if (invoke) {
    try {
      await initSqlite(invoke)
      installStoragePatch()
      return true
    } catch (error) {
      // Jangan sentuh data lama bila SQLite gagal; jatuh ke IndexedDB.
      console.error("[storage] SQLite lokal gagal, fallback IndexedDB:", error)
      backend = null
      mem.clear()
      mode = "none"
    }
  }
  if (!custom && typeof indexedDB === "undefined") return false
  try {
    backend = custom ?? new IndexedDbKvBackend()
    const stored = await backend.loadAll()
    for (const [k, v] of stored) mem.set(k, v)

    // Migrasi sekali: kunci besar yang masih di localStorage → IDB.
    // localStorage menang bila keduanya ada (versi lama aplikasi menulis ke sana terakhir).
    const toMigrate: Array<[string, string]> = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key || neverMove(key)) continue
      const value = localStorage.getItem(key)
      if (value === null) continue
      if (BIG_EXACT.has(key) || BIG_PREFIXES.some((p) => key.startsWith(p)) || value.length >= AUTO_MOVE_CHARS) {
        toMigrate.push([key, value])
      }
    }
    if (toMigrate.length) {
      await writeEntries(toMigrate)
      for (const [k, v] of toMigrate) {
        mem.set(k, v)
        localStorage.removeItem(k)
      }
      console.info(`[big-storage] migrasi ${toMigrate.length} kunci localStorage → IndexedDB`)
    }
  } catch (error) {
    console.warn("[big-storage] IndexedDB tidak tersedia — tetap memakai localStorage:", error)
    backend = null
    mem.clear()
    return false
  }
  mode = "indexeddb"
  installStoragePatch()
  return true
}

/**
 * localStorage ledger yang belum sama dengan SQLite diserap sekali (migrasi
 * atau tulis yang terputus sebelum fsync), lalu shadow dihapus.
 */
async function absorbLedgerShadows(sqlite: TauriSqliteKvBackend): Promise<void> {
  const shadow = new Map<string, string>()
  for (const key of POS_LEDGER_KEYS) {
    const value = localStorage.getItem(key)
    if (value != null) shadow.set(key, value)
  }
  // Jurnal antrean: satu kunci per item — cari semua shadow berawalan journal.
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)
    if (!key || !isPosOutboxJournalKey(key)) continue
    const value = localStorage.getItem(key)
    if (value != null) shadow.set(key, value)
  }
  const plan = ledgerShadowPlan(mem, shadow)
  if (plan.write.length) {
    await sqlite.writeBatch(plan.write)
    for (const [key, value] of plan.write) mem.set(key, value)
  }
  for (const key of plan.drop) localStorage.removeItem(key)
}

function installStoragePatch() {
  if (!backend) return
  const proto = Storage.prototype
  const origGet = proto.getItem
  const origSet = proto.setItem
  const origRemove = proto.removeItem
  rawSetItem = origSet
  rawRemoveItem = origRemove
  const isLocal = (s: Storage) => {
    try {
      return s === window.localStorage
    } catch {
      return false
    }
  }
  proto.getItem = function (this: Storage, key: string) {
    if (isLocal(this) && isBigKey(String(key))) return mem.has(String(key)) ? (mem.get(String(key)) as string) : null
    return origGet.call(this, key)
  }
  proto.setItem = function (this: Storage, key: string, value: string) {
    const k = String(key)
    const v = String(value)
    if (v.length >= 1_500_000) {
      void import("@/lib/perf-telemetry").then(({ warnIfPayloadLarge }) => {
        warnIfPayloadLarge(k, v.length)
      })
    }
    if (isLocal(this) && mode === "sqlite" && isPosLedgerKey(k)) {
      // Shadow dulu (selamat bila proses mati sebelum fsync), baru antrean SQLite.
      mem.set(k, v)
      try {
        rawSetItem.call(this, k, v)
      } catch {
        /* kuota WebView penuh — SQLite tetap sumber setelah commit */
      }
      markDirty(k, v)
      return
    }
    if (isLocal(this) && (mode === "sqlite" ? isManagedSqliteKey(k) : !neverMove(k) && (isBigKey(k) || v.length >= AUTO_MOVE_CHARS))) {
      mem.set(k, v)
      markDirty(k, v)
      // Salinan lama (bila ada) jangan dibiarkan memenuhi kuota.
      origRemove.call(this, k)
      return
    }
    origSet.call(this, key, value)
  }
  proto.removeItem = function (this: Storage, key: string) {
    const k = String(key)
    if (isLocal(this) && mem.has(k)) {
      mem.delete(k)
      markDirty(k, null)
    }
    origRemove.call(this, key)
  }

  const flushNow = () => void flushBigStorage(true)
  window.addEventListener("pagehide", flushNow)
  window.addEventListener("beforeunload", flushNow)
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushNow()
  })
  active = true
  ;(window as unknown as { __bigStorage?: unknown }).__bigStorage = {
    backend: backend.name,
    keys: bigStorageKeys,
    flush: flushBigStorage,
  }
}
