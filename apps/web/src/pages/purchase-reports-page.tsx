"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  DownloadIcon,
  FileBarChartIcon,
  PackageSearchIcon,
  PrinterIcon,
  ShoppingCartIcon,
  TruckIcon,
} from "lucide-react"
import { toast } from "sonner"
import { CompanyPrintHeader } from "@/components/company-print-header"
import { PeriodDateRangePicker } from "@/components/period-date-range-picker"
import { ShellMainContent } from "@/components/shell-main-content"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { formatMoney } from "@/lib/currency-settings"
import { useTx } from "@/lib/i18n"
import { formatPeriodRangeLabel, monthToDateRange, type PeriodRange } from "@/lib/period-range"
import {
  buildPurchaseByProduct,
  buildPurchaseByVendor,
  buildPurchaseDocuments,
  summarizePurchaseReport,
} from "@/lib/purchase-report"
import { GR_STORAGE_KEY } from "@/lib/gr-store"
import { PO_STORAGE_KEY } from "@/lib/po-store"
import { downloadCsv } from "@/lib/valuation-store"
import { businessDate } from "@/lib/business-day"
import { cn } from "@/lib/utils"

type TabId = "documents" | "vendor" | "product"

function fmtQty(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2)
}

export function PurchaseReportsPage() {
  const tx = useTx()
  const [period, setPeriod] = useState<PeriodRange>(() => monthToDateRange())
  const [allTime, setAllTime] = useState(false)
  const [vendor, setVendor] = useState("")
  const [source, setSource] = useState<"all" | "po" | "gr">("all")
  const [tab, setTab] = useState<TabId>("documents")
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PO_STORAGE_KEY || e.key === GR_STORAGE_KEY || e.key === null) {
        setTick((n) => n + 1)
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const filters = useMemo(
    () => ({
      period: allTime ? null : period,
      vendor: vendor.trim() || undefined,
      source,
    }),
    [allTime, period, vendor, source, tick], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const docs = useMemo(() => buildPurchaseDocuments(filters), [filters])
  const vendors = useMemo(() => buildPurchaseByVendor(docs), [docs])
  const products = useMemo(() => buildPurchaseByProduct(filters), [filters])
  const summary = useMemo(() => summarizePurchaseReport(docs), [docs])

  const periodLabel = allTime
    ? tx("All time", "Semua waktu")
    : formatPeriodRangeLabel(period)

  async function onPrint() {
    toast.message(tx("Opening print dialog…", "Membuka dialog cetak…"))
    const result = await printPrintRootAfterPaint({ title: tx("Purchase Report", "Laporan Pembelian") })
    if (!result.ok) toast.error(result.error)
  }

  async function onExport() {
    const stamp = businessDate(new Date())
    if (tab === "vendor") {
      await downloadCsv(
        `purchase-by-vendor-${stamp}.csv`,
        ["Vendor", "PO Count", "GR Count", "PO Amount", "GR Amount", "Qty Received"],
        vendors.map((r) => [r.vendor, r.poCount, r.grCount, r.poAmount, r.grAmount, r.qtyReceived]),
        { title: tx("Purchase by Vendor", "Pembelian per Vendor") },
      )
    } else if (tab === "product") {
      await downloadCsv(
        `purchase-by-product-${stamp}.csv`,
        ["SKU", "Name", "Qty Ordered", "Qty Received", "PO Amount", "Receipt Count"],
        products.map((r) => [r.sku, r.name, r.qtyOrdered, r.qtyReceived, r.poAmount, r.receiptCount]),
        { title: tx("Purchase by Product", "Pembelian per Produk") },
      )
    } else {
      await downloadCsv(
        `purchase-documents-${stamp}.csv`,
        ["Date", "Type", "Number", "Vendor", "Status", "Amount", "Qty", "Lines", "Linked PO"],
        docs.map((r) => [
          r.date,
          r.kind === "po" ? "PO" : "GR",
          r.number,
          r.vendor,
          r.status,
          r.amount,
          r.qty,
          r.lineCount,
          r.linkedPo ?? "",
        ]),
        { title: tx("Purchase Documents", "Dokumen Pembelian") },
      )
    }
    toast.success(tx("CSV exported", "CSV diekspor"))
  }

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-5 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                {tx("Purchase Report", "Laporan Pembelian")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {tx(
                  "PO and goods receipt summary for the selected period.",
                  "Ringkasan pesanan pembelian dan penerimaan barang per periode.",
                )}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void onExport()}>
                <DownloadIcon />
                {tx("Export CSV", "Ekspor CSV")}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void onPrint()}>
                <PrinterIcon />
                {tx("Print", "Cetak")}
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{tx("Filters", "Filter")}</CardTitle>
              <CardDescription>{periodLabel}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="grid gap-1.5 sm:col-span-2">
                <Label>{tx("Period", "Periode")}</Label>
                <PeriodDateRangePicker
                  value={period}
                  onChange={(r) => {
                    setAllTime(false)
                    setPeriod(r)
                  }}
                  allowAllTime
                  isAllTime={allTime}
                  onClear={() => setAllTime(true)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="pr-vendor">{tx("Vendor", "Vendor")}</Label>
                <Input
                  id="pr-vendor"
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  placeholder={tx("All vendors", "Semua vendor")}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>{tx("Source", "Sumber")}</Label>
                <Select value={source} onValueChange={(v) => setSource(v as typeof source)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tx("PO + Receipts", "PO + Penerimaan")}</SelectItem>
                    <SelectItem value="po">{tx("Purchase Orders only", "Hanya PO")}</SelectItem>
                    <SelectItem value="gr">{tx("Goods Receipts only", "Hanya penerimaan")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SummaryStat
              icon={<ShoppingCartIcon className="size-4" />}
              label={tx("Purchase orders", "Pesanan pembelian")}
              value={`${summary.poCount}`}
              hint={formatMoney(summary.poAmount)}
            />
            <SummaryStat
              icon={<PackageSearchIcon className="size-4" />}
              label={tx("Goods receipts", "Penerimaan")}
              value={`${summary.grCount}`}
              hint={`${summary.grPostedCount} ${tx("posted", "terposting")} · ${formatMoney(summary.grAmount)}`}
            />
            <SummaryStat
              icon={<TruckIcon className="size-4" />}
              label={tx("Vendors", "Vendor")}
              value={`${summary.vendorCount}`}
              hint={`${fmtQty(summary.qtyReceived)} ${tx("qty received", "qty diterima")}`}
            />
            <SummaryStat
              icon={<FileBarChartIcon className="size-4" />}
              label={tx("Ordered qty", "Qty dipesan")}
              value={fmtQty(summary.qtyOrdered)}
              hint={`${fmtQty(summary.qtyReceived)} ${tx("received", "diterima")}`}
            />
          </div>

          <div data-print-root className="hidden print:block">
            <CompanyPrintHeader title={tx("Purchase Report", "Laporan Pembelian")} subtitle={periodLabel} />
          </div>

          <Tabs value={tab} onValueChange={(v) => setTab(v as TabId)}>
            <TabsList>
              <TabsTrigger value="documents">{tx("Documents", "Dokumen")}</TabsTrigger>
              <TabsTrigger value="vendor">{tx("By vendor", "Per vendor")}</TabsTrigger>
              <TabsTrigger value="product">{tx("By product", "Per produk")}</TabsTrigger>
            </TabsList>

            <TabsContent value="documents" className="mt-3">
              <ReportTable empty={docs.length === 0}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Date", "Tanggal")}</TableHead>
                    <TableHead>{tx("Type", "Jenis")}</TableHead>
                    <TableHead>{tx("Number", "Nomor")}</TableHead>
                    <TableHead>{tx("Vendor", "Vendor")}</TableHead>
                    <TableHead>{tx("Status", "Status")}</TableHead>
                    <TableHead className="text-right">{tx("Qty", "Qty")}</TableHead>
                    <TableHead className="text-right">{tx("Amount", "Nilai")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {docs.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="tabular-nums">{row.date}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{row.kind === "po" ? "PO" : "GR"}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {row.number}
                        {row.linkedPo ? (
                          <span className="ml-1 text-muted-foreground">← {row.linkedPo}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{row.vendor}</TableCell>
                      <TableCell>{row.status}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qty)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
            </TabsContent>

            <TabsContent value="vendor" className="mt-3">
              <ReportTable empty={vendors.length === 0}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tx("Vendor", "Vendor")}</TableHead>
                    <TableHead className="text-right">PO</TableHead>
                    <TableHead className="text-right">GR</TableHead>
                    <TableHead className="text-right">{tx("PO amount", "Nilai PO")}</TableHead>
                    <TableHead className="text-right">{tx("GR amount", "Nilai GR")}</TableHead>
                    <TableHead className="text-right">{tx("Qty received", "Qty diterima")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vendors.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell>{row.vendor}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.poCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.grCount}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.poAmount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.grAmount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qtyReceived)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
            </TabsContent>

            <TabsContent value="product" className="mt-3">
              <ReportTable empty={products.length === 0}>
                <TableHeader>
                  <TableRow>
                    <TableHead>SKU</TableHead>
                    <TableHead>{tx("Name", "Nama")}</TableHead>
                    <TableHead className="text-right">{tx("Ordered", "Dipesan")}</TableHead>
                    <TableHead className="text-right">{tx("Received", "Diterima")}</TableHead>
                    <TableHead className="text-right">{tx("PO amount", "Nilai PO")}</TableHead>
                    <TableHead className="text-right">{tx("Receipts", "GR")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.sku}</TableCell>
                      <TableCell>{row.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qtyOrdered)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmtQty(row.qtyReceived)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(row.poAmount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.receiptCount}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </ReportTable>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>
    </div>
  )
}

function SummaryStat({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode
  label: string
  value: string
  hint: string
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-4">
        <div className="rounded-md bg-muted p-2 text-muted-foreground">{icon}</div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-lg font-semibold tabular-nums tracking-tight">{value}</p>
          <p className="truncate text-xs text-muted-foreground">{hint}</p>
        </div>
      </CardContent>
    </Card>
  )
}

function ReportTable({
  children,
  empty,
}: {
  children: ReactNode
  empty: boolean
}) {
  const tx = useTx()
  return (
    <div className={cn("overflow-x-auto rounded-lg border", empty && "opacity-90")}>
      <Table>{children}</Table>
      {empty ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">
          {tx("No rows for this filter.", "Tidak ada data untuk filter ini.")}
        </p>
      ) : null}
    </div>
  )
}
