"use client"

import { useEffect, useState } from "react"
import { Card } from "@starter/ui/card"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { formatIdr } from "@/lib/public-site"

type Row = Record<string, unknown>

type Column = {
  key: string
  label: string
  money?: boolean
}

type Props = {
  title: string
  note?: string
  collection: string
  month?: string
  kind?: string
  currency?: string
  columns: Column[]
}

const PAGE = 50

export function OwnerCloudTable({
  title,
  note,
  collection,
  month,
  kind,
  currency = "IDR",
  columns,
}: Props) {
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setPage(0)
  }, [query, collection, month, kind])

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const params = new URLSearchParams({
        collection,
        offset: String(page * PAGE),
        limit: String(PAGE),
      })
      if (month) params.set("month", month)
      if (kind) params.set("kind", kind)
      if (query.trim()) params.set("q", query.trim())
      setLoading(true)
      void fetch(`/api/owner/rows?${params.toString()}`)
        .then(async (res) => {
          const data = (await res.json()) as { error?: string; total?: number; rows?: Row[] }
          if (!res.ok || data.error) {
            setError(data.error || "cloud-unavailable")
            setRows([])
            setTotal(0)
            return
          }
          setError(null)
          setRows(Array.isArray(data.rows) ? data.rows : [])
          setTotal(Number(data.total) || 0)
        })
        .catch(() => {
          setError("cloud-unavailable")
          setRows([])
          setTotal(0)
        })
        .finally(() => setLoading(false))
    }, 250)
    return () => window.clearTimeout(handle)
  }, [collection, month, kind, page, query])

  const pages = Math.max(1, Math.ceil(total / PAGE))
  const from = total === 0 ? 0 : page * PAGE + 1
  const to = Math.min(total, (page + 1) * PAGE)

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        </div>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Cari"
          className="h-8 w-48"
        />
      </div>
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                {columns.map((column) => (
                  <th key={column.key} className="px-4 py-3 font-medium">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-8 text-center text-muted-foreground">
                    {loading
                      ? "Memuat…"
                      : error
                        ? "Data cloud belum tersedia. Deploy ulang Code.gs, lalu biarkan master mengunggah selisihnya."
                        : "Tidak ada baris pada tampilan ini."}
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => (
                  <tr key={String(row.id ?? index)} className="border-b last:border-0 align-top">
                    {columns.map((column) => {
                      const value = row[column.key]
                      const text =
                        column.money && typeof value === "number"
                          ? formatIdr(value, currency)
                          : column.key === "lines" && Array.isArray(value)
                            ? value
                                .map((line) => {
                                  const item = line as { name?: string; qty?: number }
                                  return `${item.name ?? "Item"} × ${item.qty ?? 0}`
                                })
                                .join(", ")
                            : value == null || value === ""
                              ? "—"
                              : String(value)
                      return (
                        <td key={column.key} className="px-4 py-3">
                          {text}
                        </td>
                      )
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
          <span>
            {from}–{to} dari {total}
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 0}
              onClick={() => setPage((current) => Math.max(0, current - 1))}
            >
              Sebelumnya
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page + 1 >= pages}
              onClick={() => setPage((current) => current + 1)}
            >
              Berikutnya
            </Button>
          </div>
        </div>
      </Card>
    </section>
  )
}
