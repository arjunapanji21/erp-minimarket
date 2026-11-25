import { PageSkeleton } from "@/components/loading-skeletons"

/** Placeholder halaman saat chunk lazy di-load (perf Fase 3 — bukan teks kosong). */
export function RouteFallback() {
  return <PageSkeleton testId="route-fallback" />
}
