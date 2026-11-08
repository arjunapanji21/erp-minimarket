/**
 * Telemetry ringan Phase 5 / Phase 0 guardrail.
 * Aktifkan lewat `localStorage.KIT_PERF_GUARD=1` atau `?perf=1`.
 * Tidak mengirim ke jaringan — hanya `console` + ring buffer in-memory.
 */

const RING_MAX = 48

export type PerfSample = {
  at: string
  kind: "page" | "hydrate" | "store" | "warn"
  name: string
  ms?: number
  bytes?: number
  detail?: string
}

const ring: PerfSample[] = []
let pageMarks = new Map<string, number>()

function envEnabled(): boolean {
  if (typeof window === "undefined") return false
  try {
    if (window.localStorage?.getItem("KIT_PERF_GUARD") === "1") return true
  } catch {
    /* ignore */
  }
  try {
    return new URLSearchParams(window.location.search).get("perf") === "1"
  } catch {
    return false
  }
}

export function isPerfGuardEnabled(): boolean {
  return envEnabled()
}

function push(sample: PerfSample): void {
  ring.push(sample)
  if (ring.length > RING_MAX) ring.shift()
  if (!envEnabled()) return
  const parts = [`[perf] ${sample.kind}:${sample.name}`]
  if (sample.ms != null) parts.push(`${Math.round(sample.ms)}ms`)
  if (sample.bytes != null) parts.push(`${(sample.bytes / 1024).toFixed(1)}KB`)
  if (sample.detail) parts.push(sample.detail)
  if (sample.kind === "warn") console.warn(parts.join(" "))
  else console.info(parts.join(" "))
}

export function getPerfSamples(): readonly PerfSample[] {
  return ring
}

/** Mulai ukur buka rute (panggil lagi dengan path sama untuk selesai). */
export function markPageOpen(path: string): void {
  const now = performance.now()
  const prev = pageMarks.get(path)
  if (prev != null) {
    push({
      at: new Date().toISOString(),
      kind: "page",
      name: path,
      ms: now - prev,
    })
    pageMarks.delete(path)
    return
  }
  pageMarks.set(path, now)
  // Bersihkan mark lama (navigasi cepat).
  if (pageMarks.size > 12) {
    const oldest = pageMarks.keys().next().value
    if (oldest) pageMarks.delete(oldest)
  }
}

/** Catat durasi hydrate koleksi. */
export function recordHydrateDuration(
  collection: string,
  ms: number,
  opts?: { rows?: number; outcome?: string },
): void {
  push({
    at: new Date().toISOString(),
    kind: "hydrate",
    name: collection,
    ms,
    detail: opts
      ? `${opts.outcome ?? "?"}${opts.rows != null ? ` · ${opts.rows} rows` : ""}`
      : undefined,
  })
}

/** Estimasi ukuran string store + warning bila besar. */
export function recordStoreSize(key: string, serialized: string): void {
  const bytes = serialized.length
  push({
    at: new Date().toISOString(),
    kind: "store",
    name: key,
    bytes,
  })
  warnIfPayloadLarge(key, bytes)
}

const WARN_CHARS = 1_500_000

/** Guardrail Phase 0: payload JSON besar. */
export function warnIfPayloadLarge(label: string, charLength: number): void {
  if (charLength < WARN_CHARS) return
  push({
    at: new Date().toISOString(),
    kind: "warn",
    name: label,
    bytes: charLength,
    detail: `JSON > ${(WARN_CHARS / 1_000_000).toFixed(1)}M chars`,
  })
}

/** p95 kasar dari sampel `kind` terakhir. */
export function approxP95Ms(kind: PerfSample["kind"]): number | null {
  const values = ring
    .filter((s) => s.kind === kind && typeof s.ms === "number")
    .map((s) => s.ms as number)
    .sort((a, b) => a - b)
  if (values.length === 0) return null
  const idx = Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)
  return values[idx] ?? null
}
