import gsap from "gsap"
import {
  ChartColumnIcon,
  FolderIcon,
  LayoutDashboardIcon,
  SearchIcon,
  Settings2Icon,
  TrendingUpIcon,
  UsersIcon,
} from "lucide-react"
import { useEffect, useRef } from "react"
import { AppLogo } from "@/components/app-logo"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { entrance } from "@/lib/page-motion"
import { cn } from "@/lib/utils"

const metrics = [
  { label: "Omzet Bersih", value: "Rp 12.500.000", trend: "+12,5%" },
  { label: "Member Baru", value: "34", trend: "+8%" },
  { label: "Transaksi Hari Ini", value: "412", trend: "+5,2%" },
  { label: "Rata-rata Nota", value: "Rp 30.340", trend: "+4,5%" },
]

const navIcons = [
  LayoutDashboardIcon,
  FolderIcon,
  UsersIcon,
  ChartColumnIcon,
  Settings2Icon,
]

const tableRows = [
  { header: "Indomie Goreng", status: "Stok menipis", target: "18", reviewer: "Sari" },
  { header: "Aqua 600 ml", status: "Tersedia", target: "29", reviewer: "Budi" },
  { header: "Teh Botol Sosro", status: "Tersedia", target: "10", reviewer: "Sari" },
]

export function LoginDashboardPreview({ className }: { className?: string }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    if (reducedMotion || !panelRef.current) {
      return
    }

    // Animate only the rounded preview wrapper — not inner content.
    const ctx = gsap.context(() => {
      gsap.set(panelRef.current, { x: 48, opacity: 0 })
      gsap.to(panelRef.current, {
        x: 0,
        opacity: 1,
        duration: entrance.contentDuration,
        delay: entrance.contentDelay,
        ease: "power2.out",
      })
    }, rootRef)

    return () => ctx.revert()
  }, [reducedMotion])

  return (
    <div
      ref={rootRef}
      aria-hidden
      className={cn(
        "relative h-full overflow-hidden bg-muted max-lg:hidden",
        className,
      )}
    >
      <div
        ref={panelRef}
        className="absolute inset-y-[10%] left-16 right-0 flex overflow-hidden rounded-l-xl bg-background text-foreground shadow-2xl ring-1 ring-black/10 dark:ring-white/10"
      >
        <aside className="flex w-14 shrink-0 flex-col items-center gap-3 bg-[var(--root-background)] py-4 text-sidebar-foreground">
          <AppLogo className="mb-2 size-5 rounded-sm" decorative />
          {navIcons.map((Icon, index) => (
            <div
              key={Icon.displayName ?? index}
              className={cn(
                "flex size-8 items-center justify-center rounded-md",
                index === 0
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "opacity-70",
              )}
            >
              <Icon className="size-4" />
            </div>
          ))}
          <div className="mt-auto flex size-8 items-center justify-center rounded-full bg-sidebar-accent text-xs font-medium text-sidebar-accent-foreground">
            D
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col bg-background">
          <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
            <div className="text-sm text-muted-foreground">
              Beranda <span className="mx-1">/</span>{" "}
              <span className="text-foreground">Dasbor</span>
            </div>
            <div className="ms-auto flex h-8 w-40 items-center gap-2 rounded-lg border border-border bg-muted/40 px-2 text-xs text-muted-foreground">
              <SearchIcon className="size-3.5" />
              Cari
            </div>
          </header>

          <div className="flex flex-1 flex-col gap-4 overflow-hidden p-4">
            <div className="grid grid-cols-2 gap-2">
              {metrics.map((metric) => (
                <div
                  key={metric.label}
                  data-preview-metric
                  className="min-w-0 overflow-hidden rounded-xl bg-gradient-to-t from-primary/5 to-card p-2.5 ring-1 ring-foreground/10 dark:bg-card dark:from-transparent"
                >
                  <p className="truncate text-[10px] leading-tight text-muted-foreground">
                    {metric.label}
                  </p>
                  <div className="mt-1 flex min-w-0 items-center justify-between gap-1.5">
                    <p className="min-w-0 truncate text-base font-semibold tabular-nums tracking-tight">
                      {metric.value}
                    </p>
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-border px-1 py-0.5 text-[9px] leading-none text-muted-foreground">
                      <TrendingUpIcon className="size-2.5" />
                      {metric.trend}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="min-h-0 flex-1 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Omzet harian</p>
                  <p className="text-xs text-muted-foreground">Bulan berjalan</p>
                </div>
                <div className="flex gap-1">
                  {["MTD", "7 hr", "30 hr"].map((range, index) => (
                    <span
                      key={range}
                      className={cn(
                        "rounded-md px-2 py-1 text-[10px]",
                        index === 0
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {range}
                    </span>
                  ))}
                </div>
              </div>
              <svg
                viewBox="0 0 400 120"
                className="h-28 w-full"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id="loginChartFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 90 C40 80, 70 40, 110 55 C150 70, 180 30, 220 45 C260 60, 300 20, 340 35 C370 45, 390 55, 400 50 L400 120 L0 120 Z"
                  fill="url(#loginChartFill)"
                />
                <path
                  d="M0 90 C40 80, 70 40, 110 55 C150 70, 180 30, 220 45 C260 60, 300 20, 340 35 C370 45, 390 55, 400 50"
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
              <div className="grid grid-cols-[1.4fr_0.8fr_0.5fr_0.8fr] gap-2 border-b border-border px-3 py-2 text-[10px] font-medium text-muted-foreground">
                <span>Produk</span>
                <span>Status</span>
                <span>Stok</span>
                <span>Kasir</span>
              </div>
              {tableRows.map((row) => (
                <div
                  key={row.header}
                  className="grid grid-cols-[1.4fr_0.8fr_0.5fr_0.8fr] gap-2 border-b border-border/60 px-3 py-2 text-xs last:border-b-0"
                >
                  <span className="truncate font-medium">{row.header}</span>
                  <span className="truncate text-muted-foreground">{row.status}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {row.target}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {row.reviewer}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
