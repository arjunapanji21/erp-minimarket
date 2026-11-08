import { useCallback, useEffect, useState } from "react"
import { Button } from "@starter/ui/button"
import {
  fetchCollectionPage,
  HISTORY_PAGE_SIZE,
  type CollectionPageQuery,
} from "@/lib/master-history"

/** Baris "Menampilkan X dari Y · Muat lebih banyak" untuk riwayat yang dipaging dari master. */
export function LoadMoreFromMaster(props: {
  shown: number
  total: number | null
  loading: boolean
  error?: string | null
  onLoadMore: () => void
}) {
  const { shown, total, loading, error, onLoadMore } = props
  const hasMore = total === null || shown < total
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" data-testid="load-more-from-master">
      <span>
        Menampilkan {shown.toLocaleString("id-ID")}
        {total !== null ? ` dari ${total.toLocaleString("id-ID")} di master` : ""}
        {error ? ` · ${error}` : ""}
      </span>
      {hasMore ? (
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={onLoadMore}>
          {loading ? "Memuat…" : "Muat lebih banyak"}
        </Button>
      ) : null}
    </div>
  )
}

/**
 * Paging riwayat lama dari master. `startOffset` = jumlah baris yang sudah ada
 * di cache lokal (hasil hydrate terbaru), halaman berikutnya mulai dari sana.
 * Wave 3: `query` boleh `kind` / `from` / `to` (reset otomatis saat berubah).
 */
export function useMasterHistoryPages<T>(input: {
  collection: string
  startOffset: number
  normalize: (row: Record<string, unknown>) => T | null
  query?: Omit<CollectionPageQuery, "limit" | "offset">
}) {
  const { collection, startOffset, normalize, query } = input
  const filterKey = JSON.stringify(query ?? {})
  const [rows, setRows] = useState<T[]>([])
  const [offset, setOffset] = useState(startOffset)
  const [total, setTotal] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setRows([])
    setOffset(startOffset)
    setTotal(null)
    setError(null)
  }, [collection, startOffset, filterKey])

  const loadMore = useCallback(async () => {
    setLoading(true)
    setError(null)
    const page = await fetchCollectionPage(collection, {
      ...(query ?? {}),
      offset,
      limit: HISTORY_PAGE_SIZE,
    })
    setLoading(false)
    if (!page) {
      setError("master tidak terjangkau")
      return
    }
    setTotal(page.total)
    setOffset(offset + page.rows.length)
    const next = page.rows.map(normalize).filter((r): r is T => r !== null)
    setRows((prev) => [...prev, ...next])
    if (page.rows.length === 0) setTotal(offset)
  }, [collection, normalize, offset, query, filterKey])
  return { rows, total, loading, error, loadMore, resetKey: filterKey }
}
