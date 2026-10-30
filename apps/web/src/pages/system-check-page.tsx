import { useMemo } from "react"
import { ArrowLeftIcon, ShieldAlertIcon } from "lucide-react"
import { AppLogo } from "@/components/app-logo"
import { SystemCheckPanel } from "@/components/system-check-panel"
import { loadCompanyInfo } from "@/lib/company-info"
import { useLicense } from "@/lib/licensing/use-license"
import { licenceSummary } from "@/lib/system-check-licence"

/**
 * R10: halaman darurat — dibuka dari layar masuk atau layar error tanpa login aplikasi.
 * Tetap wajib PIN pemilik/admin; di PC master memakai jalur loopback yang jalan walau database rusak.
 */
export function SystemCheckPage() {
  const { state, enforced } = useLicense()
  const licence = useMemo(() => () => licenceSummary(state, enforced), [state, enforced])
  const company = useMemo(() => loadCompanyInfo(), [])
  const brand = company.name.replace(/\s*-\s*POS.*$/i, "").trim() || company.name

  return (
    <div
      className="relative min-h-svh overflow-x-hidden text-foreground"
      style={{
        background:
          "radial-gradient(1200px 600px at 50% -10%, color-mix(in oklab, var(--primary) 14%, transparent), transparent 55%), radial-gradient(900px 500px at 100% 100%, color-mix(in oklab, var(--primary) 8%, transparent), transparent 50%), var(--background)",
      }}
      data-testid="system-check-page"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "linear-gradient(color-mix(in oklab, var(--foreground) 6%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in oklab, var(--foreground) 6%, transparent) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(ellipse 70% 60% at 50% 30%, black, transparent)",
        }}
      />

      <header className="relative z-10 border-b border-border/60 bg-background/70 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <AppLogo className="size-8 shrink-0 rounded-md" alt="" decorative />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight sm:text-base">{brand}</p>
              <p className="text-muted-foreground text-xs">Mode Darurat · tanpa login aplikasi</p>
            </div>
          </div>
          <a
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm transition-colors"
            href="/login"
            data-testid="system-check-back"
          >
            <ArrowLeftIcon className="size-3.5" />
            <span className="hidden sm:inline">Kembali ke masuk</span>
            <span className="sm:hidden">Masuk</span>
          </a>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-10">
        <div className="flex items-start gap-3 sm:gap-4">
          <div className="bg-destructive/10 text-destructive flex size-11 shrink-0 items-center justify-center rounded-xl sm:size-12">
            <ShieldAlertIcon className="size-5 sm:size-6" aria-hidden />
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Cek &amp; Perbaiki Sistem</h1>
            <p className="text-muted-foreground max-w-xl text-sm leading-relaxed sm:text-[15px]">
              Gunakan bila aplikasi error, database bermasalah, atau toko tidak bisa dipakai. Satu tombol memeriksa
              layanan, database, backup, stok, shift, jam, dan lisensi — lalu memperbaiki yang aman secara otomatis.
            </p>
          </div>
        </div>

        <SystemCheckPanel licence={licence} emergency />
      </main>
    </div>
  )
}
