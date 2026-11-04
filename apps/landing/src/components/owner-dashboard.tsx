import Image from "next/image"
import Link from "next/link"
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  PackageIcon,
  ShoppingCartIcon,
} from "lucide-react"
import { Badge } from "@starter/ui/badge"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  formatIdr,
  type OwnerSummary,
  type PublicProduct,
  type PublicSiteData,
} from "@/lib/public-site"
import { BRAND_NAME } from "@/lib/site"

function stockBadge(status: PublicProduct["stockStatus"]) {
  if (status === "available") {
    return <Badge variant="outline" className="text-emerald-700">Tersedia</Badge>
  }
  if (status === "low") {
    return <Badge variant="outline" className="text-amber-700">Menipis</Badge>
  }
  return <Badge variant="outline" className="text-rose-700">Habis</Badge>
}

export function OwnerDashboard({
  site,
  summary,
}: {
  site: PublicSiteData
  summary: OwnerSummary | null
}) {
  const storeName = site.config.storeName || BRAND_NAME
  const currency = summary?.currency ?? site.ownerMetrics?.currency ?? "IDR"
  const revenue = Number(summary?.revenueToday ?? site.ownerMetrics?.revenueToday ?? 0)
  const txCount = Number(
    summary?.transactionsToday ?? site.ownerMetrics?.transactionsToday ?? 0,
  )
  const voids = Number(summary?.voidCountToday ?? site.ownerMetrics?.voidCountToday ?? 0)
  const refunds = Number(
    summary?.refundCountToday ?? site.ownerMetrics?.refundCountToday ?? 0,
  )
  const productCount = summary?.productCount ?? site.products.length
  const available = summary?.availableCount ?? site.products.filter((p) => p.stockStatus === "available").length
  const low = summary?.lowCount ?? site.products.filter((p) => p.stockStatus === "low").length
  const out = summary?.outCount ?? site.products.filter((p) => p.stockStatus === "out").length

  const publishedLabel = summary?.publishedAt
    ? `Data per ${new Date(summary.publishedAt).toLocaleString("id-ID")}`
    : site.publishedAt
      ? `Data per ${new Date(site.publishedAt).toLocaleString("id-ID")}`
      : "Belum ada snapshot dari toko"

  const attention = [...site.products]
    .filter((p) => p.stockStatus === "low" || p.stockStatus === "out")
    .slice(0, 12)

  const salesCards = [
    { label: "Omzet hari ini", value: formatIdr(revenue, currency), hint: "Snapshot publikasi" },
    { label: "Transaksi hari ini", value: String(txCount), hint: "Nota selesai" },
    { label: "Void hari ini", value: String(voids), hint: "Dibatalkan" },
    { label: "Refund hari ini", value: String(refunds), hint: "Retur" },
  ]

  const stockCards = [
    { label: "Produk terpublikasi", value: String(productCount) },
    { label: "Tersedia", value: String(available) },
    { label: "Stok menipis", value: String(low) },
    { label: "Habis", value: String(out) },
  ]

  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className="hidden w-56 shrink-0 flex-col bg-[var(--root-background)] text-primary-foreground md:flex">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-4">
          <Image src="/logo.png" alt="" width={28} height={28} className="size-7 rounded-md" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium leading-tight">{storeName}</p>
            <p className="text-[10px] text-primary-foreground/60">Owner · website</p>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-3 text-sm">
          <span className="flex items-center gap-2 rounded-md bg-white/10 px-3 py-2">
            <LayoutDashboardIcon className="size-4" />
            Dashboard
          </span>
          <Link
            href="/"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-primary-foreground/75 hover:bg-white/5 hover:text-primary-foreground"
          >
            <PackageIcon className="size-4" />
            Website publik
          </Link>
        </nav>
        <form action="/api/owner/logout" method="post" className="border-t border-white/10 p-3">
          <button
            type="submit"
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-primary-foreground/80 hover:bg-white/5"
          >
            <LogOutIcon className="size-4" />
            Keluar
          </button>
        </form>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3 md:px-6">
          <div>
            <p className="text-xs text-muted-foreground md:hidden">{storeName}</p>
            <h1 className="text-lg font-semibold tracking-tight">Dashboard Owner</h1>
            <p className="text-xs text-muted-foreground">{publishedLabel}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted"
            >
              <ArrowLeftIcon className="size-3.5" />
              Publik
            </Link>
            <form action="/api/owner/logout" method="post" className="md:hidden">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted"
              >
                <LogOutIcon className="size-3.5" />
                Keluar
              </button>
            </form>
          </div>
        </header>

        <main className="flex-1 space-y-6 p-4 md:p-6">
          {!summary && !site.publishedAt ? (
            <Card>
              <CardHeader>
                <CardTitle>Belum ada data</CardTitle>
                <CardDescription>
                  Pastikan PC master sudah Publikasi Cloud, dan env{" "}
                  <code className="text-xs">PUBLIC_OWNER_URL</code> /{" "}
                  <code className="text-xs">PUBLIC_SITE_URL</code> terpasang di
                  Vercel.
                </CardDescription>
              </CardHeader>
            </Card>
          ) : null}

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <ShoppingCartIcon className="size-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold">Penjualan</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {salesCards.map((card) => (
                <Card key={card.label} className="@container/card">
                  <CardHeader className="pb-2">
                    <CardDescription>{card.label}</CardDescription>
                    <CardTitle className="text-2xl font-semibold tabular-nums">
                      {card.value}
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">{card.hint}</p>
                  </CardHeader>
                </Card>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <PackageIcon className="size-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold">Stok (publik)</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {stockCards.map((card) => (
                <Card key={card.label}>
                  <CardHeader className="pb-2">
                    <CardDescription>{card.label}</CardDescription>
                    <CardTitle className="text-2xl font-semibold tabular-nums">
                      {card.value}
                    </CardTitle>
                  </CardHeader>
                </Card>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangleIcon className="size-4 text-amber-600" />
              <h2 className="text-sm font-semibold">Perlu perhatian</h2>
            </div>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Produk</th>
                      <th className="px-4 py-3 font-medium">Kategori</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Harga</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attention.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                          Tidak ada item menipis/habis pada katalog publik.
                        </td>
                      </tr>
                    ) : (
                      attention.map((p) => (
                        <tr key={p.id} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{p.name}</td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {p.category || "—"}
                          </td>
                          <td className="px-4 py-3">{stockBadge(p.stockStatus)}</td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {typeof p.price === "number"
                              ? formatIdr(p.price, currency)
                              : "—"}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </section>

          <p className="text-xs text-muted-foreground">
            Halaman ini hanya monitoring dari snapshot cloud. Kasir, stok
            operasional, dan laporan lengkap tetap di aplikasi desktop toko.
          </p>
        </main>
      </div>
    </div>
  )
}
