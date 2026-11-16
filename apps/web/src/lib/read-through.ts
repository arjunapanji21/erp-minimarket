/**
 * #119 tahap 2: lapisan data read-through / write-through untuk slave & browser.
 * Murni (tanpa localStorage/fetch langsung): sumber, cache, jam, dan outbox disuntikkan sehingga mudah dites.
 *
 * Baca: master dulu → perbarui cache; master tidak terjangkau → cache + tanda usang. ETag mencegah unduh ulang
 * objek yang tidak berubah. Tulis: langsung ke master; jaringan putus → outbox; 409 → ConflictError (tidak menimpa diam-diam).
 */

export const CACHE_REFRESH_MS = 5 * 60_000
export const CACHE_MAX_AGE_MS = 10 * 60_000

export type Fetched<T> = { kind: "ok"; value: T; etag?: string } | { kind: "not-modified" }

export type CacheEntry<T> = { value: T; etag?: string; fetchedAt: number }

export type CacheStore<T> = {
  get(key: string): CacheEntry<T> | null
  set(key: string, entry: CacheEntry<T>): void
}

export type ReadResult<T> = {
  value: T
  source: "master" | "cache"
  /** Cache lebih tua dari CACHE_MAX_AGE_MS, atau master tidak terjangkau. */
  stale: boolean
  fetchedAt: number
}

export class NoDataError extends Error {
  constructor(key: string) {
    super(`Master tidak terjangkau dan belum ada cache untuk "${key}"`)
    this.name = "NoDataError"
  }
}

export class ConflictError extends Error {
  constructor(message = "Data sudah diubah perangkat lain (konflik versi)") {
    super(message)
    this.name = "ConflictError"
  }
}

/** Galat HTTP dari sumber/penulis; `status` dipakai untuk membedakan konflik vs jaringan. */
export class HttpStatusError extends Error {
  readonly status: number
  constructor(status: number, message?: string) {
    super(message ?? `HTTP ${status}`)
    this.status = status
    this.name = "HttpStatusError"
  }
}

export type ReadThroughOptions<T> = {
  key: string
  /** Ambil dari master; `etag` = ETag cache saat ini (bila ada) → boleh jawab not-modified. */
  fetch: (etag: string | undefined) => Promise<Fetched<T>>
  cache: CacheStore<T>
  now?: () => number
  maxAgeMs?: number
}

export type ReadThrough<T> = {
  /** Cache segar → cache; selain itu tarik dari master (fallback cache bila gagal). */
  get(): Promise<ReadResult<T>>
  /** Paksa tarik dari master (siklus 5 menit / setelah tulis). */
  refresh(): Promise<ReadResult<T>>
}

export function createReadThrough<T>(opts: ReadThroughOptions<T>): ReadThrough<T> {
  const now = opts.now ?? Date.now
  const maxAge = opts.maxAgeMs ?? CACHE_MAX_AGE_MS
  let inflight: Promise<ReadResult<T>> | null = null

  const fromCache = (entry: CacheEntry<T>, stale: boolean): ReadResult<T> => ({
    value: entry.value,
    source: "cache",
    stale,
    fetchedAt: entry.fetchedAt,
  })

  async function pull(): Promise<ReadResult<T>> {
    const cached = opts.cache.get(opts.key)
    try {
      const res = await opts.fetch(cached?.etag)
      const at = now()
      if (res.kind === "not-modified") {
        if (!cached) throw new NoDataError(opts.key)
        const entry = { ...cached, fetchedAt: at }
        opts.cache.set(opts.key, entry)
        return { value: entry.value, source: "master", stale: false, fetchedAt: at }
      }
      opts.cache.set(opts.key, { value: res.value, etag: res.etag, fetchedAt: at })
      return { value: res.value, source: "master", stale: false, fetchedAt: at }
    } catch (error) {
      // Konflik/izin (4xx) bukan "master mati": jangan menyamarkan dengan cache.
      if (error instanceof HttpStatusError && error.status >= 400 && error.status < 500) throw error
      if (error instanceof NoDataError) throw error
      if (cached) return fromCache(cached, true)
      throw new NoDataError(opts.key)
    }
  }

  const refresh = () => {
    inflight ??= pull().finally(() => {
      inflight = null
    })
    return inflight
  }

  return {
    refresh,
    async get() {
      const cached = opts.cache.get(opts.key)
      if (cached && now() - cached.fetchedAt < maxAge) return fromCache(cached, false)
      return refresh()
    },
  }
}

/** Penundaan siklus penyegaran: dasar ± jitter agar banyak klien tidak menyerbu master bersamaan. */
export function nextRefreshDelay(random: () => number = Math.random, baseMs = CACHE_REFRESH_MS, jitter = 0.2): number {
  return Math.round(baseMs * (1 + (random() * 2 - 1) * jitter))
}

export type OutboxItem<W> = { id: string; payload: W; queuedAt: number }

export type WriteThroughOptions<W, R> = {
  /** Kirim ke master dengan kunci idempoten. */
  send: (payload: W, idempotencyKey: string) => Promise<R>
  /** Antrekan bila master tidak terjangkau (outbox yang sudah ada). */
  enqueue: (item: OutboxItem<W>) => void
  newId: () => string
  now?: () => number
}

export type WriteOutcome<R> = { status: "saved"; result: R } | { status: "queued"; id: string }

/**
 * Tulis langsung ke master. 409 → ConflictError; kegagalan jaringan/5xx → outbox (status "queued");
 * 4xx lain (validasi/izin) dilempar apa adanya karena mengulang tidak akan membantu.
 */
export async function writeThrough<W, R>(opts: WriteThroughOptions<W, R>, payload: W): Promise<WriteOutcome<R>> {
  const id = opts.newId()
  try {
    return { status: "saved", result: await opts.send(payload, id) }
  } catch (error) {
    if (error instanceof HttpStatusError) {
      if (error.status === 409) throw new ConflictError()
      if (error.status >= 400 && error.status < 500) throw error
    }
    opts.enqueue({ id, payload, queuedAt: (opts.now ?? Date.now)() })
    return { status: "queued", id }
  }
}

/** Teks banner "data dari cache" (null = tidak perlu banner). */
export function staleBanner(result: Pick<ReadResult<unknown>, "source" | "stale" | "fetchedAt">): string | null {
  if (result.source !== "cache" && !result.stale) return null
  if (!result.stale) return null
  const time = new Date(result.fetchedAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })
  return `Data dari cache, terakhir diperbarui ${time} WIB`
}
