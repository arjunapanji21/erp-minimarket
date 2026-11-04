"use client"

import { useMemo, useState } from "react"
import {
  AlertTriangleIcon,
  PackageIcon,
  ShoppingCartIcon,
  WalletIcon,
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
import {
  getOwnerDashboard,
  rollupOwnerDashboard,
} from "@/lib/owner-dashboard-view"
import { monthToDateRange, type PeriodRange } from "@/lib/period-range"
import { OwnerShell } from "./owner-shell"
import { OwnerDailySparkline } from "./owner-daily-sparkline"
import { OwnerPeriodPicker } from "./owner-period-picker"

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
  const dash = getOwnerDashboard(site)
  const [range, setRange] = useState<PeriodRange>(() => monthToDateRange())

  const rollup = useMemo(
    () => (dash ? rollupOwnerDashboard(dash, range) : null),
    [dash, range],
  )

  const currency =
    dash?.currency ??
    summary?.currency ??
    site.ownerMetrics?.currency ??
    "IDR"

  const revenue =
    rollup?.revenue ??
    Number(summary?.revenueToday ?? site.ownerMetrics?.revenueToday ?? 0)
  const txCount =
    rollup?.transactions ??
    Number(summary?.transactionsToday ?? site.ownerMetrics?.transactionsToday ?? 0)
  const voids =
    rollup?.voidCount ??
    Number(summary?.voidCountToday ?? site.ownerMetrics?.voidCountToday ?? 0)
  const refunds =
    rollup?.refundCount ??
    Number(summary?.refundCountToday ?? site.ownerMetrics?.refundCountToday ?? 0)

  const productCount =
    dash?.inventory.productCount ?? summary?.productCount ?? site.products.length
  const available =
    dash?.inventory.availableCount ??
    summary?.availableCount ??
    site.products.filter((p) => p.stockStatus === "available").length
  const low =
    dash?.inventory.lowCount ??
    summary?.lowCount ??
    site.products.filter((p) => p.stockStatus === "low").length
  const out =
    dash?.inventory.outCount ??
    summary?.outCount ??
    site.products.filter((p) => p.stockStatus === "out").length
  const promoCount =
    dash != null
      ? dash.sales.promoActiveCount + dash.sales.promoScheduledCount
      : (summary?.promoCount ?? site.promos?.length ?? 0)

  const publishedLabel = summary?.publishedAt
    ? `Data per ${new Date(summary.publishedAt).toLocaleString("id-ID")}`
    : site.publishedAt
      ? `Data per ${new Date(site.publishedAt).toLocaleString("id-ID")}`
      : "Belum ada snapshot dari toko"

  const attention =
    dash?.inventory.attention ??
    [...site.products]
      .filter((p) => p.stockStatus === "low" || p.stockStatus === "out")
      .slice(0, 12)

  const recentSales = rollup?.recentSales ?? dash?.sales.recentSales ?? []
  const series = rollup?.series ?? dash?.dailySeries ?? []

  const salesCards = [
    { label: "Omzet periode", value: formatIdr(revenue, currency), hint: "Setelah retur" },
    { label: "Transaksi", value: String(txCount), hint: "Nota selesai" },
    { label: "Void", value: String(voids), hint: "Dibatalkan" },
    { label: "Refund", value: String(refunds), hint: "Retur" },
  ]

  const stockCards = [
    { label: "Produk terpublikasi", value: String(productCount) },
    { label: "Tersedia", value: String(available) },
    { label: "Stok menipis", value: String(low) },
    { label: "Habis", value: String(out) },
    { label: "Promo", value: String(promoCount) },
  ]

  return (
    <OwnerShell site={site} publishedLabel={publishedLabel}>
      <div className="flex flex-1 flex-col gap-4 p-4 md:gap-6 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight md:text-2xl">
              Selamat datang kembali
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Ringkasan monitoring dari snapshot cloud toko. Operasional kasir
              tetap di aplikasi desktop.
            </p>
          </div>
          <OwnerPeriodPicker value={range} onChange={setRange} />
        </div>

        {!summary && !site.publishedAt ? (
          <Card>
            <CardHeader>
              <CardTitle>Belum ada data</CardTitle>
              <CardDescription>
                Pastikan PC master sudah Publikasi Cloud, dan env{" "}
                <code className="text-xs">PUBLIC_GAS_URL</code> +{" "}
                <code className="text-xs">PUBLIC_PUBLISH_SECRET</code> terpasang.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : null}

        {dash && !rollup?.fromSeries ? (
          <p className="text-xs text-amber-700">
            Deret harian terbatas pada snapshot ini — publish ulang ERP untuk
            filter periode penuh (hingga ~1 tahun).
          </p>
        ) : null}

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <ShoppingCartIcon className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Penjualan</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {salesCards.map((card) => (
              <Card key={card.label}>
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

        {dash ? (
          <section className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Omzet harian (periode)</CardDescription>
                <CardTitle className="text-lg font-semibold tabular-nums">
                  {formatIdr(revenue, currency)}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  {txCount} transaksi · rata-rata{" "}
                  {formatIdr(rollup?.avgTicket ?? 0, currency)}
                  {rollup?.itemsSold
                    ? ` · ${rollup.itemsSold} item`
                    : null}
                </p>
              </CardHeader>
              <div className="px-6 pb-4">
                <OwnerDailySparkline series={series} />
              </div>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2">
                  <WalletIcon className="size-4 text-muted-foreground" />
                  <CardDescription>Likuiditas · posisi snapshot</CardDescription>
                </div>
                <CardTitle className="text-2xl font-semibold tabular-nums">
                  {formatIdr(dash.finance.liquidityTotal, currency)}
                </CardTitle>
                <p className="text-xs text-muted-foreground">
                  Kas {formatIdr(dash.finance.cashTotal, currency)} · Bank{" "}
                  {formatIdr(dash.finance.bankTotal, currency)}
                </p>
                <p className="text-xs text-muted-foreground">
                  AP terbuka {dash.finance.apOpenCount} (
                  {formatIdr(dash.finance.apOutstanding, currency)}) · AR{" "}
                  {dash.finance.arOpenCount} (
                  {formatIdr(dash.finance.arOutstanding, currency)})
                </p>
              </CardHeader>
            </Card>
          </section>
        ) : null}

        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <PackageIcon className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Stok &amp; promo · posisi snapshot</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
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

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <AlertTriangleIcon className="size-4 text-amber-600" />
              <h2 className="text-sm font-semibold">Perhatian stok</h2>
            </div>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-sm">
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
                        <td
                          colSpan={4}
                          className="px-4 py-8 text-center text-muted-foreground"
                        >
                          Tidak ada item menipis/habis pada snapshot.
                        </td>
                      </tr>
                    ) : (
                      attention.map((p) => (
                        <tr key={p.id} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{p.name}</td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {p.category || "—"}
                          </td>
                          <td className="px-4 py-3">
                            {stockBadge(p.stockStatus)}
                          </td>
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

          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Penjualan POS terbaru</h2>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Nota</th>
                      <th className="px-4 py-3 font-medium">Waktu</th>
                      <th className="px-4 py-3 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {!recentSales.length ? (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-4 py-8 text-center text-muted-foreground"
                        >
                          {dash
                            ? "Tidak ada nota pada rentang ini."
                            : "Publish ulang ERP untuk menampilkan ringkasan nota (tanpa detail kasir)."}
                        </td>
                      </tr>
                    ) : (
                      recentSales.map((sale) => (
                        <tr
                          key={`${sale.number}-${sale.completedAt}`}
                          className="border-b last:border-0"
                        >
                          <td className="px-4 py-3 font-mono text-xs font-medium">
                            {sale.number}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {new Date(sale.completedAt).toLocaleString("id-ID")}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {formatIdr(sale.total, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </section>
        </div>
      </div>
    </OwnerShell>
  )
}
