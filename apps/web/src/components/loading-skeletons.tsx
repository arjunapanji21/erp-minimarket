import { Skeleton } from "@starter/ui/skeleton"
import { TableCell, TableRow } from "@starter/ui/table"
import { cn } from "@/lib/utils"

/** Widths cycle per column so skeleton rows look like real text, not a solid block. */
const CELL_WIDTHS = ["w-24", "w-40", "w-16", "w-20", "w-28", "w-12"]

/**
 * Skeleton rows rendered inside an existing `<TableBody>`; height matches a real
 * row (`h-10` cells + padding) so the table does not jump when data arrives.
 */
export function TableRowsSkeleton({
  columns,
  rows = 6,
}: {
  columns: number
  rows?: number
}) {
  const cols = Math.max(1, columns)
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <TableRow key={r} data-testid="table-row-skeleton" aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => (
            <TableCell key={c} className="h-10">
              <Skeleton
                className={cn("h-4 max-w-full", CELL_WIDTHS[(c + r) % CELL_WIDTHS.length])}
              />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  )
}

/** Standalone table-shaped skeleton (toolbar + header + rows) for panels without a table yet. */
export function TableSkeleton({
  rows = 6,
  columns = 5,
  toolbar = true,
  className,
  label = "Memuat data",
}: {
  rows?: number
  columns?: number
  toolbar?: boolean
  className?: string
  label?: string
}) {
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-3", className)}
      role="status"
      aria-live="polite"
      aria-label={label}
      data-testid="table-skeleton"
    >
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-full max-w-64" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="ml-auto h-8 w-24" />
        </div>
      ) : null}
      <div className="overflow-hidden rounded-lg border">
        <div className="flex gap-4 border-b bg-muted/50 px-3 py-3">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton key={c} className="h-3 min-w-0 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }, (_, r) => (
          <div key={r} className="flex h-[41px] items-center gap-4 border-b px-3 last:border-b-0">
            {Array.from({ length: columns }, (_, c) => (
              <div key={c} className="min-w-0 flex-1">
                <Skeleton
                  className={cn("h-4 max-w-full", CELL_WIDTHS[(c + r) % CELL_WIDTHS.length])}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Inline value placeholder (KPI number, badge count) sized like the text it replaces. */
export function ValueSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block h-[1em] w-24 max-w-full align-middle", className)} />
}

/** KPI card grid placeholder; pass the real grid `className` so columns match. */
export function KpiCardsSkeleton({
  count = 4,
  className,
}: {
  count?: number
  className?: string
}) {
  return (
    <div
      // A given className replaces the default grid so it can copy the real grid exactly.
      className={className ?? "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"}
      role="status"
      aria-label="Memuat ringkasan"
      data-testid="kpi-skeleton"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-3 rounded-xl border p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-32 max-w-full" />
          <Skeleton className="h-3 w-40 max-w-full" />
        </div>
      ))}
    </div>
  )
}

/** Whole-page placeholder: header, KPI row, chart/panel block, table rows. */
export function PageSkeleton({
  className,
  testId = "page-skeleton",
  label = "Memuat halaman",
  ...rest
}: {
  className?: string
  testId?: string
  label?: string
} & Record<`data-${string}`, string>) {
  return (
    <div
      className={cn("flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6", className)}
      data-testid={testId}
      role="status"
      aria-live="polite"
      aria-label={label}
      {...rest}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-28 shrink-0" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <TableSkeleton rows={5} />
    </div>
  )
}

/** Two-line list rows (title + meta, value on the right) matching `divide-y` dashboard lists. */
export function ListRowsSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <ul
      className={cn("divide-border divide-y", className)}
      role="status"
      aria-label="Memuat daftar"
      data-testid="list-skeleton"
    >
      {Array.from({ length: rows }, (_, i) => (
        <li
          key={i}
          className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <div className="grid min-w-0 flex-1 gap-1.5">
            <Skeleton className="h-4 w-44 max-w-full" />
            <Skeleton className="h-3 w-28 max-w-full" />
          </div>
          <Skeleton className="h-4 w-20 shrink-0" />
        </li>
      ))}
    </ul>
  )
}

/** Document form placeholder (header, field grid, line table) for PO/GR/stock-taking forms. */
export function FormSkeleton({ fields = 6, lines = 4 }: { fields?: number; lines?: number }) {
  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6"
      role="status"
      aria-live="polite"
      aria-label="Memuat formulir"
      data-testid="form-skeleton"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-2">
          <Skeleton className="h-5 w-48 max-w-full" />
          <Skeleton className="h-3 w-72 max-w-full" />
        </div>
        <div className="flex shrink-0 gap-2">
          <Skeleton className="h-9 w-20" />
          <Skeleton className="h-9 w-24" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="grid gap-2">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
      <TableSkeleton rows={lines} columns={5} toolbar={false} />
    </div>
  )
}
