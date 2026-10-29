import { Component, type ErrorInfo, type ReactNode } from "react"

type State = { error: Error | null }

/**
 * R10: layar error ramah kasir (bukan layar putih). Menawarkan muat ulang dan
 * jalan darurat "Cek & Perbaiki Sistem". Detail teknis disimpan ke console untuk
 * paket support; tidak ada data rahasia yang ditampilkan.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[app-error]", error, info.componentStack)
    try {
      localStorage.setItem(
        "starter.last-app-error",
        JSON.stringify({ at: new Date().toISOString(), message: String(error?.message ?? error).slice(0, 500) }),
      )
    } catch {
      /* ignore */
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="flex min-h-svh items-center justify-center bg-neutral-50 p-6 text-neutral-900" role="alert" data-testid="app-error-screen">
        <div className="max-w-md space-y-4 rounded-lg border bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold">Aplikasi mengalami kendala</h1>
          <p className="text-sm text-neutral-600">
            Data penjualan yang sudah tersimpan tetap aman. Coba muat ulang. Bila masih muncul, pemilik/admin bisa
            menjalankan Cek &amp; Perbaiki Sistem lalu mengekspor paket support untuk teknisi.
          </p>
          <p className="rounded bg-neutral-100 px-2 py-1 font-mono text-xs break-words text-neutral-600">
            {String(this.state.error.message ?? this.state.error).slice(0, 200)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-md bg-neutral-900 px-3 py-2 text-sm text-white" onClick={() => window.location.reload()}>
              Muat ulang
            </button>
            <a className="rounded-md border px-3 py-2 text-sm" href="/?cek-sistem=1" data-testid="app-error-system-check">
              Cek &amp; Perbaiki Sistem
            </a>
          </div>
        </div>
      </div>
    )
  }
}
