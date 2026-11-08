/**
 * Riwayat lama dari master per halaman (B31 / Wave 3). Cache lokal hanya memegang
 * N baris terbaru; sisanya dibaca langsung dari master lewat `limit/offset` +
 * filter `kind` / periode + header `X-Total-Count`.
 */
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, loadLanDeviceToken } from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

export const HISTORY_PAGE_SIZE = 500

export type HistoryPage = { rows: Array<Record<string, unknown>>; total: number }

export type CollectionPageQuery = {
  limit?: number
  offset: number
  /** Filter `_kind` di Nest (journal / movement / account / …). */
  kind?: string
  /** YYYY-MM-DD inklusif. */
  from?: string
  to?: string
  /** Default Nest: `date` bila from/to diisi. */
  dateField?: string
  search?: string
  order?: "asc" | "desc"
}

export async function fetchCollectionPage(
  collection: string,
  input: CollectionPageQuery,
): Promise<HistoryPage | null> {
  const base = resolveKitApiBaseUrl()
  if (!base) return null
  const limit = input.limit ?? HISTORY_PAGE_SIZE
  const params = new URLSearchParams()
  params.set("limit", String(limit))
  params.set("offset", String(Math.max(0, input.offset)))
  params.set("order", input.order === "asc" ? "asc" : "desc")
  if (input.kind) params.set("kind", input.kind)
  if (input.from) params.set("from", input.from.slice(0, 10))
  if (input.to) params.set("to", input.to.slice(0, 10))
  if (input.dateField) params.set("dateField", input.dateField)
  if (input.search?.trim()) params.set("search", input.search.trim())
  try {
    const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
    const res = await fetch(
      `${base}/collections/${encodeURIComponent(collection)}?${params.toString()}`,
      { headers: token ? { "x-device-token": token, ...lanUserSessionHeaders() } : {} },
    )
    if (!res.ok) return null
    const rows = (await res.json()) as Array<Record<string, unknown>>
    if (!Array.isArray(rows)) return null
    const total = Number(res.headers.get("x-total-count"))
    return { rows, total: Number.isFinite(total) ? total : input.offset + rows.length }
  } catch {
    return null
  }
}

/** Gabung baris lama ke daftar yang ada tanpa duplikat (id). */
export function mergeById<T extends { id: string }>(current: T[], older: T[]): T[] {
  const seen = new Set(current.map((r) => r.id))
  const extra = older.filter((r) => r && !seen.has(r.id))
  return extra.length ? [...current, ...extra] : current
}
