"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import {
  AlertTriangleIcon,
  CloudOffIcon,
  EyeIcon,
  PackageIcon,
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
  type PublicOwnerDashboard,
  type PublicSiteData,
} from "@/lib/public-site"
import {
  classifyOwnerSlug,
  getOwnerDashboard,
  isPeriodAwareOwnerModule,
  rollupOwnerDashboard,
  type OwnerModuleKind,
} from "@/lib/owner-dashboard-view"
import { monthToDateRange, toDateKey, type PeriodRange } from "@/lib/period-range"
import { OwnerShell } from "./owner-shell"
import { OwnerDailySparkline } from "./owner-daily-sparkline"
import { OwnerPeriodPicker } from "./owner-period-picker"
import { OwnerModuleDetail } from "./owner-module-detail"

type Props = {
  site: PublicSiteData
  publishedLabel: string
  groupLabel: string
  title: string
  slug: string
  /** Cuplikan modul (secret). Kosong bila belum dipublish ulang. */
  detail?: PublicOwnerDashboard | null
}

type Kpi = { label: string; value: string; hint?: string }

function moduleKpis(
  slug: string,
  kind: OwnerModuleKind,
  dash: PublicOwnerDashboard,
  rollup: ReturnType<typeof rollupOwnerDashboard> | null,
): Kpi[] {
  const c = dash.currency
  if (slug === "finance/ar") {
    return [
      { label: "AR terbuka", value: String(dash.finance.arOpenCount), hint: formatIdr(dash.finance.arOutstanding, c) },
    ]
  }
  if (slug === "finance/ap") {
    return [
      { label: "AP terbuka", value: String(dash.finance.apOpenCount), hint: formatIdr(dash.finance.apOutstanding, c) },
    ]
  }
  if (slug === "finance/statements" && dash.mtd.cogs != null) {
    return [
      { label: "Omzet bulan ini", value: formatIdr(dash.mtd.revenue, c) },
      { label: "HPP", value: formatIdr(dash.mtd.cogs, c) },
      { label: "Laba kotor", value: formatIdr(dash.mtd.grossProfit ?? 0, c) },
    ]
  }
  if (slug === "finance/cash-bank") {
    return [
      { label: "Likuiditas", value: formatIdr(dash.finance.liquidityTotal, c), hint: `${dash.finance.cashAccounts} rekening` },
      { label: "Kas", value: formatIdr(dash.finance.cashTotal, c) },
      { label: "Bank", value: formatIdr(dash.finance.bankTotal, c) },
    ]
  }
  if (slug === "inventory/valuation" && dash.valuation) {
    return [
      { label: "Nilai persediaan", value: formatIdr(dash.valuation.totalValue, c) },
      { label: "Unit", value: String(dash.valuation.totalUnits) },
      { label: "SKU", value: String(dash.valuation.skuCount) },
    ]
  }
  switch (kind) {
    case "finance":
      return [
        {
          label: "Likuiditas",
          value: formatIdr(dash.finance.liquidityTotal, c),
          hint: `${dash.finance.cashAccounts} rekening · posisi snapshot`,
        },
        {
          label: "Kas",
          value: formatIdr(dash.finance.cashTotal, c),
        },
        {
          label: "Bank",
          value: formatIdr(dash.finance.bankTotal, c),
        },
        {
          label: "AP terbuka",
          value: String(dash.finance.apOpenCount),
          hint: formatIdr(dash.finance.apOutstanding, c),
        },
        {
          label: "AR terbuka",
          value: String(dash.finance.arOpenCount),
          hint: formatIdr(dash.finance.arOutstanding, c),
        },
      ]
    case "procurement":
      return [
        {
          label: "PO terbuka",
          value: String(dash.procurement.poOpenCount),
          hint: "Posisi snapshot",
        },
        {
          label: "Menunggu GR",
          value: String(dash.procurement.poAwaitingReceiptCount),
        },
        {
          label: "GR draft",
          value: String(dash.procurement.grDraftCount),
        },
        {
          label: "GR posting bulan ini",
          value: String(dash.procurement.grPostedThisMonthCount),
        },
        {
          label: "Vendor",
          value: String(dash.procurement.vendorCount),
        },
      ]
    case "inventory":
      return [
        {
          label: "Produk terpublikasi",
          value: String(dash.inventory.productCount),
          hint: "Posisi snapshot",
        },
        {
          label: "Tersedia",
          value: String(dash.inventory.availableCount),
        },
        {
          label: "Menipis",
          value: String(dash.inventory.lowCount),
        },
        {
          label: "Habis",
          value: String(dash.inventory.outCount),
        },
      ]
    case "analytics":
      return [
        {
          label: "Omzet periode",
          value: formatIdr(rollup?.revenue ?? 0, c),
          hint: "Setelah retur",
        },
        {
          label: "Transaksi",
          value: String(rollup?.transactions ?? 0),
        },
        {
          label: "Rata-rata nota",
          value: formatIdr(rollup?.avgTicket ?? 0, c),
        },
        {
          label: "Item terjual",
          value: String(rollup?.itemsSold ?? 0),
        },
        {
          label: "Void / Refund",
          value: `${rollup?.voidCount ?? 0} / ${rollup?.refundCount ?? 0}`,
        },
        ...(dash.mtd.cogs != null
          ? [
              { label: "HPP bulan ini", value: formatIdr(dash.mtd.cogs, c) },
              { label: "Laba kotor", value: formatIdr(dash.mtd.grossProfit ?? 0, c) },
            ]
          : []),
      ]
    case "sales":
      return [
        {
          label: "Promo aktif",
          value: String(dash.sales.promoActiveCount),
          hint: `${dash.sales.promoScheduledCount} terjadwal · posisi snapshot`,
        },
        {
          label: "Pelanggan (master)",
          value: String(dash.sales.customerCount),
        },
        {
          label: "Omzet hari ini",
          value: formatIdr(dash.today.revenue, c),
          hint: "Snapshot hari publish",
        },
        {
          label: "Transaksi hari ini",
          value: String(dash.today.transactions),
        },
      ]
    case "shifts":
      return [
        {
          label: "Shift terbuka",
          value: dash.shifts.openShift ? "Ya" : "Tidak",
          hint: "Posisi snapshot",
        },
        {
          label: "Tutup 7 hari",
          value: String(dash.shifts.closedLast7Days),
        },
        {
          label: "Void periode",
          value: String(rollup?.voidCount ?? dash.today.voidCount),
        },
        {
          label: "Refund periode",
          value: String(rollup?.refundCount ?? dash.today.refundCount),
        },
      ]
    default:
      return [
        {
          label: "Omzet periode",
          value: formatIdr(rollup?.revenue ?? dash.today.revenue, c),
        },
        {
          label: "Likuiditas",
          value: formatIdr(dash.finance.liquidityTotal, c),
          hint: "Posisi snapshot",
        },
        {
          label: "Stok perhatian",
          value: String(dash.inventory.lowCount + dash.inventory.outCount),
        },
      ]
  }
}

function stockBadge(status: "available" | "low" | "out") {
  if (status === "available") {
    return <Badge variant="outline" className="text-emerald-700">Tersedia</Badge>
  }
  if (status === "low") {
    return <Badge variant="outline" className="text-amber-700">Menipis</Badge>
  }
  return <Badge variant="outline" className="text-rose-700">Habis</Badge>
}

/** Halaman modul owner — read-only dari agregat snapshot (tanpa data kasir mentah). */
export function OwnerModulePage({
  site,
  publishedLabel,
  groupLabel,
  title,
  slug,
  detail = null,
}: Props) {
  const dash = detail ?? getOwnerDashboard(site)
  const kind = classifyOwnerSlug(slug)
  const monthTable =
    slug === "inventory/stock" ||
    slug === "analytics" ||
    slug === "sales/reports" ||
    slug === "sales/shifts"
  const periodAware = isPeriodAwareOwnerModule(kind) || monthTable
  const [range, setRange] = useState<PeriodRange>(() => monthToDateRange())
  const rollup = useMemo(
    () => (dash && periodAware ? rollupOwnerDashboard(dash, range) : null),
    [dash, range, periodAware],
  )
  const currency = dash?.currency ?? site.ownerMetrics?.currency ?? "IDR"
  const kpis = dash ? moduleKpis(slug, kind, dash, rollup) : []
  const detailTable =
    slug.startsWith("finance/") ||
    slug.startsWith("procurement/") ||
    slug.startsWith("inventory") ||
    slug === "analytics" ||
    slug === "sales/reports" ||
    slug === "sales/shifts" ||
    slug === "sales/customers" ||
    slug === "sales/members"

  const crumbs = [
    { label: "Beranda", href: "/" },
    { label: "Dasbor", href: "/owner" },
    { label: groupLabel, href: "/owner" },
    { label: title },
  ]

  return (
    <OwnerShell site={site} publishedLabel={publishedLabel} crumbs={crumbs}>
      <div className="flex flex-1 flex-col gap-4 p-4 md:gap-6 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight md:text-2xl">
                {title}
              </h1>
              <Badge variant="outline" className="gap-1 text-xs">
                <EyeIcon className="size-3" />
                Read-only
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Tampilan baca dari snapshot cloud. Angka mengikuti unggahan terakhir
              master, bukan data langsung dari kasir.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {periodAware ? (
              <OwnerPeriodPicker value={range} onChange={setRange} />
            ) : null}
            <Badge variant="secondary" className="text-xs">
              Snapshot
            </Badge>
          </div>
        </div>

        {!dash ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CloudOffIcon className="size-4 text-muted-foreground" />
                Agregat modul belum tersedia
              </CardTitle>
              <CardDescription className="leading-relaxed">
                Publish ulang dari ERP master agar{" "}
                <code className="text-xs">ownerDashboard</code> terisi. Sementara
                lihat{" "}
                <Link href="/owner" className="underline underline-offset-2">
                  Ringkasan
                </Link>
                .
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-5">
            {kpis.map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription>{card.label}</CardDescription>
                  <CardTitle className="text-2xl font-semibold tabular-nums">
                    {card.value}
                  </CardTitle>
                  {card.hint ? (
                    <p className="text-xs text-muted-foreground">{card.hint}</p>
                  ) : null}
                </CardHeader>
              </Card>
            ))}
          </section>
        )}

        {dash && kind === "analytics" ? (
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Omzet harian (periode)</CardDescription>
              <CardTitle className="text-lg font-semibold tabular-nums">
                {formatIdr(rollup?.revenue ?? 0, currency)}
              </CardTitle>
              {dash && rollup && !rollup.fromSeries ? (
                <p className="text-xs text-amber-700">
                  Deret terbatas — publish ulang ERP untuk rentang penuh.
                </p>
              ) : null}
            </CardHeader>
            <div className="px-6 pb-4">
              <OwnerDailySparkline series={rollup?.series ?? dash.dailySeries} />
            </div>
          </Card>
        ) : null}

        {dash && detailTable ? (
          <OwnerModuleDetail
            slug={slug}
            dash={dash}
            month={toDateKey(range.to).slice(0, 7)}
          />
        ) : null}

        {dash && kind === "analytics" && !detailTable ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Penjualan POS terbaru</h2>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Nota</th>
                      <th className="px-4 py-3 font-medium">Waktu</th>
                      <th className="px-4 py-3 font-medium text-right">Item</th>
                      <th className="px-4 py-3 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(rollup?.recentSales ?? dash.sales.recentSales).length ===
                    0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-8 text-center text-muted-foreground"
                        >
                          Tidak ada penjualan pada rentang ini.
                        </td>
                      </tr>
                    ) : (
                      (rollup?.recentSales ?? dash.sales.recentSales).map(
                        (sale) => (
                          <tr
                            key={`${sale.number}-${sale.completedAt}`}
                            className="border-b last:border-0"
                          >
                            <td className="px-4 py-3 font-mono text-xs font-medium">
                              {sale.number}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">
                              {new Date(sale.completedAt).toLocaleString(
                                "id-ID",
                              )}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {sale.itemCount}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {formatIdr(sale.total, currency)}
                            </td>
                          </tr>
                        ),
                      )
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </section>
        ) : null}

        {dash && kind === "shifts" && !detailTable ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Shift tertutup (7 hari)</h2>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="px-4 py-3 font-medium">Tanggal</th>
                      <th className="px-4 py-3 font-medium text-right">Nota</th>
                      <th className="px-4 py-3 font-medium text-right">
                        Omzet tunai
                      </th>
                      <th className="px-4 py-3 font-medium text-right">
                        Selisih
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {dash.shifts.recent.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-8 text-center text-muted-foreground"
                        >
                          Belum ada shift tertutup pada jendela 7 hari.
                        </td>
                      </tr>
                    ) : (
                      dash.shifts.recent.map((row, i) => (
                        <tr
                          key={`${row.closedOn}-${i}`}
                          className="border-b last:border-0"
                        >
                          <td className="px-4 py-3 font-medium">
                            {row.closedOn}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {row.transactionCount}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {formatIdr(row.cashSalesTotal, currency)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            {row.variance == null
                              ? "—"
                              : formatIdr(row.variance, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </section>
        ) : null}

        {dash && kind === "inventory" && !detailTable ? (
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
                    {dash.inventory.attention.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-8 text-center text-muted-foreground"
                        >
                          Tidak ada item menipis/habis pada snapshot.
                        </td>
                      </tr>
                    ) : (
                      dash.inventory.attention.map((p) => (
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
        ) : null}

        {slug === "sales/promotions" && (site.promos?.length ?? 0) > 0 ? (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold">Promo dari snapshot</h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {site.promos!.slice(0, 12).map((promo) => (
                <li key={promo.id}>
                  <Card>
                    <CardHeader className="pb-3">
                      <CardDescription>
                        {promo.status === "active" ? "Aktif" : "Terjadwal"} ·{" "}
                        {promo.headline}
                      </CardDescription>
                      <CardTitle className="text-sm">{promo.name}</CardTitle>
                    </CardHeader>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {kind === "other" && !dash ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <PackageIcon className="size-4 text-muted-foreground" />
              <h2 className="text-sm font-semibold">Cuplikan katalog publik</h2>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {site.products.slice(0, 8).map((p) => (
                <Card key={p.id}>
                  <CardHeader className="pb-3">
                    <CardDescription className="truncate">
                      {p.category || "Umum"}
                    </CardDescription>
                    <CardTitle className="line-clamp-2 text-sm font-medium">
                      {p.name}
                    </CardTitle>
                    <p className="text-xs text-muted-foreground capitalize">
                      {p.stockStatus}
                    </p>
                  </CardHeader>
                </Card>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </OwnerShell>
  )
}
