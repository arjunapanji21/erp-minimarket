"use client"

/**
 * Responsive table for the stock ledger pages (Kartu Stok / Batch / Saldo):
 * - wide containers: a real <table> with a sticky header inside a bounded scroll box;
 * - narrow containers (phones): stacked cards, so the page never scrolls sideways;
 * - an explicit empty state and a simple server/client pagination footer.
 */
import type { ReactNode } from "react"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@starter/ui/select"
import { useTx } from "@/lib/i18n"
import { formatStockQty } from "@/components/stock-ledger/stock-ledger-format"
import { cn } from "@/lib/utils"

export type StockLedgerColumn<T> = {
  id: string
  header: string
  align?: "left" | "right"
  /** Rendered in the desktop table cell and (unless `hideOnCard`) on the mobile card. */
  cell: (row: T) => ReactNode
  /** Used as the card title on phones instead of a label/value pair. */
  primary?: boolean
  hideOnCard?: boolean
  className?: string
}

export type StockLedgerPagination = { pageIndex: number; pageSize: number }

export function StockLedgerTable<T>({
  rows,
  columns,
  getRowId,
  empty,
  rowCount,
  pagination,
  onPaginationChange,
  pageSizes = [10, 25, 50, 100],
  testId,
}: {
  rows: T[]
  columns: StockLedgerColumn<T>[]
  getRowId: (row: T) => string
  /** Shown instead of the table when `rows` is empty. */
  empty: ReactNode
  /** Total rows across all pages. */
  rowCount: number
  pagination: StockLedgerPagination
  onPaginationChange: (next: StockLedgerPagination) => void
  pageSizes?: number[]
  testId?: string
}) {
  const tx = useTx()
  const pageCount = Math.max(1, Math.ceil(rowCount / pagination.pageSize))
  const from = rowCount === 0 ? 0 : pagination.pageIndex * pagination.pageSize + 1
  const to = Math.min(rowCount, (pagination.pageIndex + 1) * pagination.pageSize)
  const canPrev = pagination.pageIndex > 0
  const canNext = pagination.pageIndex + 1 < pageCount
  const primary = columns.find((c) => c.primary)

  if (rows.length === 0) {
    return (
      <div data-testid={testId} className="rounded-lg border border-dashed px-4 py-10 text-center">
        {empty}
      </div>
    )
  }

  return (
    <div data-testid={testId} className="flex min-w-0 flex-col gap-3">
      {/* Desktop / wide container */}
      <div className="hidden max-h-[70vh] overflow-auto rounded-lg border @2xl/main:block">
        <table className="w-full caption-bottom text-sm">
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b">
              {columns.map((col) => (
                <th
                  key={col.id}
                  scope="col"
                  className={cn(
                    "h-10 px-3 text-xs font-medium whitespace-nowrap text-muted-foreground",
                    col.align === "right" ? "text-right" : "text-left",
                    col.className,
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={getRowId(row)} className="border-b last:border-b-0 hover:bg-muted/40">
                {columns.map((col) => (
                  <td
                    key={col.id}
                    className={cn(
                      "px-3 py-2 align-middle",
                      col.align === "right" ? "text-right tabular-nums whitespace-nowrap" : "text-left",
                      col.className,
                    )}
                  >
                    {col.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone / narrow container: one card per row */}
      <ul className="flex flex-col gap-2 @2xl/main:hidden">
        {rows.map((row) => (
          <li key={getRowId(row)} className="min-w-0 rounded-lg border bg-card p-3 text-sm">
            {primary ? <div className="mb-2 min-w-0">{primary.cell(row)}</div> : null}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
              {columns
                .filter((c) => !c.primary && !c.hideOnCard)
                .map((col) => (
                  <div key={col.id} className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">{col.header}</dt>
                    <dd className={cn("min-w-0 break-words", col.align === "right" && "tabular-nums")}>{col.cell(row)}</dd>
                  </div>
                ))}
            </dl>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground tabular-nums">
          {tx(
            `${formatStockQty(from)}–${formatStockQty(to)} of ${formatStockQty(rowCount)}`,
            `${formatStockQty(from)}–${formatStockQty(to)} dari ${formatStockQty(rowCount)}`,
          )}
        </p>
        <div className="flex items-center gap-2">
          <Select
            value={String(pagination.pageSize)}
            onValueChange={(v) => onPaginationChange({ pageIndex: 0, pageSize: Number(v) })}
          >
            <SelectTrigger size="sm" className="w-[7.5rem]" aria-label={tx("Rows per page", "Baris per halaman")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizes.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {tx(`${size} / page`, `${size} / hal`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="whitespace-nowrap text-muted-foreground tabular-nums">
            {pagination.pageIndex + 1} / {pageCount}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!canPrev}
            onClick={() => onPaginationChange({ ...pagination, pageIndex: pagination.pageIndex - 1 })}
            aria-label={tx("Previous page", "Halaman sebelumnya")}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!canNext}
            onClick={() => onPaginationChange({ ...pagination, pageIndex: pagination.pageIndex + 1 })}
            aria-label={tx("Next page", "Halaman berikutnya")}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      </div>
    </div>
  )
}
