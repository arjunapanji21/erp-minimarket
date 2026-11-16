/** #119 tahap 2: read-through/write-through. Jalankan: node scripts/read-through-self-check.ts */
import assert from "node:assert/strict"
import {
  ConflictError,
  HttpStatusError,
  NoDataError,
  createReadThrough,
  nextRefreshDelay,
  staleBanner,
  writeThrough,
  type CacheEntry,
} from "../src/lib/read-through.ts"

let n = 0
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn()
  n += 1
  console.log(`  ok  ${name}`)
}

function memCache<T>() {
  const m = new Map<string, CacheEntry<T>>()
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, e: CacheEntry<T>) => void m.set(k, e), m }
}

let t = 1_000_000
const now = () => t

await ok("cache segar dipakai tanpa memanggil master", async () => {
  const cache = memCache<string>()
  let calls = 0
  const rt = createReadThrough({ key: "k", cache, now, fetch: async () => (calls++, { kind: "ok", value: "v1", etag: "e1" } as const) })
  assert.equal((await rt.get()).source, "master")
  const second = await rt.get()
  assert.equal(second.source, "cache")
  assert.equal(second.stale, false)
  assert.equal(calls, 1)
})

await ok("cache lewat umur → tarik ulang dengan ETag; not-modified menyegarkan tanpa unduh", async () => {
  const cache = memCache<string>()
  const seen: Array<string | undefined> = []
  const rt = createReadThrough({
    key: "k",
    cache,
    now,
    fetch: async (etag) => {
      seen.push(etag)
      return etag ? ({ kind: "not-modified" } as const) : ({ kind: "ok", value: "v1", etag: "e1" } as const)
    },
  })
  await rt.get()
  t += 11 * 60_000
  const r = await rt.get()
  assert.deepEqual(seen, [undefined, "e1"])
  assert.equal(r.value, "v1")
  assert.equal(r.source, "master")
  assert.equal(cache.get("k")?.fetchedAt, t)
})

await ok("master mati: pakai cache + tanda usang + banner", async () => {
  const cache = memCache<string>()
  cache.set("k", { value: "lama", fetchedAt: t - 3_600_000 })
  const rt = createReadThrough({ key: "k", cache, now, fetch: async () => { throw new TypeError("network") } })
  const r = await rt.get()
  assert.equal(r.value, "lama")
  assert.equal(r.source, "cache")
  assert.equal(r.stale, true)
  assert.match(staleBanner(r) ?? "", /Data dari cache, terakhir diperbarui \d\d[.:]\d\d WIB/)
})

await ok("master mati tanpa cache → NoDataError; 403 tidak disamarkan cache", async () => {
  const rt = createReadThrough({ key: "x", cache: memCache<string>(), now, fetch: async () => { throw new TypeError("network") } })
  await assert.rejects(rt.get(), NoDataError)
  const cache = memCache<string>()
  cache.set("k", { value: "lama", fetchedAt: 0 })
  const denied = createReadThrough({ key: "k", cache, now, fetch: async () => { throw new HttpStatusError(403) } })
  await assert.rejects(denied.get(), HttpStatusError)
})

await ok("permintaan serentak digabung jadi satu", async () => {
  let calls = 0
  const rt = createReadThrough({
    key: "k",
    cache: memCache<string>(),
    now,
    fetch: async () => {
      calls++
      await new Promise((r) => setTimeout(r, 10))
      return { kind: "ok", value: "v" } as const
    },
  })
  await Promise.all([rt.refresh(), rt.refresh(), rt.get()])
  assert.equal(calls, 1)
})

await ok("jitter penyegaran dalam ±20%", () => {
  assert.equal(nextRefreshDelay(() => 0.5), 300_000)
  assert.equal(nextRefreshDelay(() => 0), 240_000)
  assert.equal(nextRefreshDelay(() => 1), 360_000)
})

await ok("tulis: sukses langsung; jaringan putus → outbox; 409 → konflik; 4xx → dilempar", async () => {
  const queued: unknown[] = []
  let behavior: "ok" | "net" | "conflict" | "bad" | "5xx" = "ok"
  const opts = {
    send: async (p: string, key: string) => {
      if (behavior === "net") throw new TypeError("network")
      if (behavior === "conflict") throw new HttpStatusError(409)
      if (behavior === "bad") throw new HttpStatusError(400, "validasi")
      if (behavior === "5xx") throw new HttpStatusError(503)
      return `${p}:${key}`
    },
    enqueue: (i: unknown) => void queued.push(i),
    newId: () => "id-1",
    now,
  }
  assert.deepEqual(await writeThrough(opts, "a"), { status: "saved", result: "a:id-1" })
  behavior = "net"
  assert.deepEqual(await writeThrough(opts, "b"), { status: "queued", id: "id-1" })
  behavior = "5xx"
  assert.equal((await writeThrough(opts, "c")).status, "queued")
  assert.equal(queued.length, 2)
  behavior = "conflict"
  await assert.rejects(writeThrough(opts, "d"), ConflictError)
  behavior = "bad"
  await assert.rejects(writeThrough(opts, "e"), HttpStatusError)
  assert.equal(queued.length, 2, "konflik/validasi tidak masuk outbox")
})

console.log(`read-through: ${n} lulus`)
