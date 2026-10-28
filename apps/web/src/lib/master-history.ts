/**
 * Riwayat lama dari master per halaman (B31). Cache lokal hanya memegang N baris
 * terbaru (audit 500, mutasi 5000, nota 500); sisanya dibaca langsung dari master
 * lewat `limit/offset` + header `X-Total-Count`.
 */
import { resolveKitApiBaseUrl } from "@/lib/kit-data-client"
import { ensureLanDeviceToken, loadLanDeviceToken } from "@/lib/lan-role-store"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"

export const HISTORY_PAGE_SIZE = 500

export type HistoryPage = { rows: Array<Record<string, unknown>>; total: number }

export async function fetchCollectionPage(
  collection: string,
  input: { limit?: number; offset: number },
): Promise<HistoryPage | null> {
  const base = resolveKitApiBaseUrl()
  if (!base) return null
  const limit = input.limit ?? HISTORY_PAGE_SIZE
  try {
    const token = (await ensureLanDeviceToken()) ?? loadLanDeviceToken()
    const res = await fetch(
      `${base}/collections/${encodeURIComponent(collection)}?limit=${limit}&offset=${input.offset}&order=desc`,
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
