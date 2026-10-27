/** Placeholder ringan saat chunk halaman dimuat (code-splitting per rute, 2f). */
export function RouteFallback() {
  return (
    <div
      className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground"
      data-testid="route-fallback"
      role="status"
      aria-live="polite"
    >
      Memuat halaman…
    </div>
  )
}
