import { Skeleton } from "@starter/ui/skeleton"

/** Placeholder halaman saat chunk lazy di-load (perf Fase 3 — bukan teks kosong). */
export function RouteFallback() {
  return (
    <div
      className="flex flex-1 flex-col gap-4 p-4 md:p-6"
      data-testid="route-fallback"
      role="status"
      aria-live="polite"
      aria-label="Memuat halaman"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="grid flex-1 gap-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
      <div className="grid gap-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-3/4" />
      </div>
    </div>
  )
}
