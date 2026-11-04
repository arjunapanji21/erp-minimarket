import {
  ChartColumnIcon,
  FolderIcon,
  LayoutDashboardIcon,
  Settings2Icon,
  TrendingUpIcon,
  UsersIcon,
} from "lucide-react"
import Image from "next/image"

const metrics = [
  { label: "Omzet hari ini", value: "Rp …", trend: "Live" },
  { label: "Transaksi", value: "…", trend: "Snapshot" },
  { label: "Stok menipis", value: "…", trend: "Publik" },
  { label: "Produk live", value: "…", trend: "Katalog" },
]

const navIcons = [
  LayoutDashboardIcon,
  FolderIcon,
  UsersIcon,
  ChartColumnIcon,
  Settings2Icon,
]

/** Panel kanan layar login — pola sama dengan ERP React LoginDashboardPreview. */
export function OwnerLoginPreview() {
  return (
    <div
      aria-hidden
      className="relative hidden h-full overflow-hidden bg-muted lg:block"
    >
      <div className="absolute inset-y-[10%] left-16 right-0 flex overflow-hidden rounded-l-xl bg-background text-foreground shadow-2xl ring-1 ring-black/10">
        <aside className="flex w-14 shrink-0 flex-col items-center gap-3 bg-[var(--root-background)] py-4 text-sidebar-foreground">
          <Image
            src="/logo.png"
            alt=""
            width={20}
            height={20}
            className="mb-2 size-5 rounded-sm"
          />
          {navIcons.map((Icon, index) => (
            <div
              key={Icon.displayName ?? index}
              className={`flex size-8 items-center justify-center rounded-md ${
                index === 0 ? "bg-primary text-primary-foreground" : "text-white/50"
              }`}
            >
              <Icon className="size-4" />
            </div>
          ))}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 items-center justify-between border-b px-4">
            <div>
              <p className="text-xs text-muted-foreground">Owner</p>
              <p className="text-sm font-medium">Dashboard monitoring</p>
            </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <TrendingUpIcon className="size-3.5 text-emerald-600" />
              Snapshot cloud
            </div>
          </header>

          <div className="grid flex-1 grid-cols-2 gap-3 overflow-hidden p-4">
            {metrics.map((m) => (
              <div
                key={m.label}
                className="rounded-xl border bg-card p-3 shadow-sm"
              >
                <p className="text-xs text-muted-foreground">{m.label}</p>
                <p className="mt-1 text-lg font-semibold tracking-tight">{m.value}</p>
                <p className="mt-1 text-[10px] text-emerald-600">{m.trend}</p>
              </div>
            ))}
            <div className="col-span-2 rounded-xl border bg-card p-3">
              <div className="mb-2 h-2 w-1/3 rounded bg-muted" />
              <div className="space-y-2">
                <div className="h-8 rounded-md bg-muted/80" />
                <div className="h-8 rounded-md bg-muted/60" />
                <div className="h-8 rounded-md bg-muted/40" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
