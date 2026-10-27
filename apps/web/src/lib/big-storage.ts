/**
 * Desktop (Tauri, Retest 6): SEMUA kunci `starter.*` (kecuali branding/tema yang
 * dibaca skrip boot) disimpan di SQLite lokal `client-store.db` lewat perintah
 * Rust bertipe (`local_store_*`, WAL + synchronous=FULL). Kunci POS (outbox,
 * nota, shift, nomor struk) ditulis seketika, bukan di-debounce. Migrasi sekali
 * jalan memindahkan data lama dari IndexedDB + localStorage tanpa kehilangan.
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

const DB_NAME = "lunakeras-store"
const STORE = "kv"
const FLUSH_DELAY_MS = 120
/** Nilai sebesar ini (karakter) otomatis dipindah ke IDB walau kuncinya belum terdaftar. */
const AUTO_MOVE_CHARS = 512 * 1024

/** Kunci yang selalu tinggal di IndexedDB. */
const BIG_EXACT = new Set([
  "starter.inventory",
  "starter.inventory.movements",
  "starter.settings.audit-logs",
  "starter.pos.sales",
  "starter.pos.members",
  "starter.sales.customers",
  "starter.finance.gl",
  "starter.messages",
  "starter.notifications-inbox",
])
const BIG_PREFIXES = ["starter.bridge.base."]

/** Kunci kecil yang wajib tetap di localStorage (tulis sinkron, dibaca sebelum boot). */
const NEVER_MOVE = new Set([
  "starter.pos.master-outbox",
  "starter.pos.master-outbox-dead",
  "starter.pos.sale-sequence",
  "starter.pos.register-code",
  "starter.auth.session",
])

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
  if (NEVER_MOVE.has(key)) return false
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

/** Tulis semua perubahan tertunda ke IndexedDB sekarang. */
export function flushBigStorage(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  if (flushing) return flushing.then(() => (dirty.size ? flushBigStorage() : undefined))
  if (dirty.size === 0) return Promise.resolve()
  const entries = [...dirty.entries()]
  dirty.clear()
  flushing = writeEntries(entries)
    .catch((error) => {
      // Kembalikan ke antrian agar dicoba lagi (mis. disk sibuk).
      for (const [k, v] of entries) if (!dirty.has(k)) dirty.set(k, v)
      console.warn("[big-storage] tulis IndexedDB gagal:", error)
      scheduleFlush(1000)
    })
    .finally(() => {
      flushing = null
    })
  return flushing
}

function scheduleFlush(delay = FLUSH_DELAY_MS) {
  if (flushTimer) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flushBigStorage()
  }, delay)
}

function markDirty(key: string, value: string | null) {
  dirty.set(key, value)
  if (mode === "sqlite" && isCritical(key)) {
    // Outbox/nota/shift: commit ke SQLite di tick berikutnya (tulisan sinkron
    // dalam satu handler tetap tergabung dalam satu transaksi).
    if (!criticalScheduled) {
      criticalScheduled = true
      queueMicrotask(() => {
        criticalScheduled = false
        void flushBigStorage()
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
  await flushBigStorage()
  if (flushing) await flushing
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
    // Baru hapus salinan lama setelah SQLite terverifikasi.
    for (const k of lsKeys) localStorage.removeItem(k)
    if (legacyIdb && source.size) {
      try {
        await legacyIdb.writeBatch([...source.keys()].map((k) => [k, null]))
      } catch {
        /* salinan lama tidak mengganggu: SQLite sudah sumber data */
      }
    }
    for (const [k, v] of verify) mem.set(k, v)
    if (source.size) console.info(`[storage] migrasi ${source.size} kunci → SQLite lokal`)
  } else {
    for (const [k, v] of stored) mem.set(k, v)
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
      if (!key || NEVER_MOVE.has(key)) continue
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

function installStoragePatch() {
  if (!backend) return
  const proto = Storage.prototype
  const origGet = proto.getItem
  const origSet = proto.setItem
  const origRemove = proto.removeItem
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
    if (isLocal(this) && (mode === "sqlite" ? isManagedSqliteKey(k) : !NEVER_MOVE.has(k) && (isBigKey(k) || v.length >= AUTO_MOVE_CHARS))) {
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

  const flushNow = () => void flushBigStorage()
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
