import { useMemo, useState } from "react"
import { TriangleAlertIcon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Separator } from "@starter/ui/separator"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { loadEntries, type AuditEntry } from "@/lib/audit-store"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { loadPosSales } from "@/lib/pos-sales-store"
import { loadPosPolicy, loadShiftHistory } from "@/lib/pos-security-store"
import { businessDate } from "@/lib/business-day"

const REVIEW_KEY = "starter.pos.exception-reviews"
type ReviewStatus = "wajar" | "tindak-lanjut"

function loadReviews(): Record<string, ReviewStatus> {
  try {
    return JSON.parse(localStorage.getItem(REVIEW_KEY) ?? "{}") as Record<string, ReviewStatus>
  } catch {
    return {}
  }
}

function isToday(iso: string): boolean {
  return businessDate(iso) === businessDate(new Date())
}

function amountOf(entry: AuditEntry): number {
  const amount = entry.metadata?.amount
  return typeof amount === "number" ? amount : 0
}

/**
 * Dashboard anomali owner: membaca audit POS + ledger penjualan + histori
 * shift, menerapkan aturan sederhana, dan memberi status tinjauan.
 * Data mentah tidak pernah diubah dari sini — hanya status tinjauan owner.
 */
export function PosExceptionsPanel() {
  const currency = loadCurrencySettings()
  const policy = loadPosPolicy()
  const [reviews, setReviews] = useState<Record<string, ReviewStatus>>(loadReviews)
  const [showAll, setShowAll] = useState(false)

  const entries = useMemo(() => loadEntries().filter((e) => e.module === "Point of Sale"), [])
  const sales = useMemo(() => loadPosSales(), [])
  const shiftHistory = useMemo(() => loadShiftHistory(), [])

  const todayEntries = entries.filter((e) => isToday(e.at))
  const todaySales = sales.filter((s) => isToday(s.completedAt))
  const deletes = todayEntries.filter((e) => e.action === "delete")
  const deletedValue = deletes.reduce((sum, e) => sum + amountOf(e), 0)
  const offlineApprovals = todayEntries.filter((e) => e.metadata?.approvalSource === "offline-local")
  const salesTotal = todaySales.reduce((sum, s) => sum + s.total, 0)
  const varianceShifts = shiftHistory.filter(
    (s) => s.variance !== null && Math.abs(s.variance) > policy.cashVarianceTolerance,
  )

  const cashierRows = useMemo(() => {
    const map = new Map<string, { name: string; sales: number; salesTotal: number; voids: number; exceptions: number }>()
    for (const sale of todaySales) {
      const row = map.get(sale.cashierUsername) ?? { name: sale.cashierName, sales: 0, salesTotal: 0, voids: 0, exceptions: 0 }
      row.sales += 1
      row.salesTotal += sale.total
      map.set(sale.cashierUsername, row)
    }
    for (const entry of deletes) {
      const key = entry.actor.username
      const row = map.get(key) ?? { name: entry.actor.name, sales: 0, salesTotal: 0, voids: 0, exceptions: 0 }
      row.voids += 1
      map.set(key, row)
    }
    for (const entry of todayEntries) {
      const row = map.get(entry.actor.username)
      if (row && (entry.action === "delete" || entry.metadata?.approvalSource === "offline-local")) row.exceptions += 1
    }
    return [...map.entries()].map(([username, row]) => ({ username, ...row }))
  }, [todaySales, deletes, todayEntries])

  const flags: { level: "tinggi" | "tinjau"; text: string }[] = []
  if (deletes.length > 5) flags.push({ level: "tinjau", text: `${deletes.length} penghapusan item/cart/nota hari ini (di atas ambang 5).` })
  if (salesTotal > 0 && deletedValue > salesTotal * 0.05) {
    flags.push({ level: "tinggi", text: `Nilai terhapus ${formatMoney(deletedValue, currency)} melebihi 5% penjualan hari ini.` })
  }
  if (offlineApprovals.length > 0) {
    flags.push({ level: "tinjau", text: `${offlineApprovals.length} approval offline belum divalidasi master — periksa sumber "offline-local".` })
  }
  if (varianceShifts.length > 0) {
    flags.push({ level: "tinggi", text: `${varianceShifts.length} shift tertutup dengan selisih kas di atas toleransi.` })
  }
  for (const row of cashierRows) {
    if (row.sales > 0 && row.voids > Math.max(3, row.sales)) {
      flags.push({ level: "tinjau", text: `${row.name}: ${row.voids} penghapusan untuk ${row.sales} penjualan — rasio tidak biasa.` })
    }
  }

  const visibleEntries = showAll ? entries.slice(0, 50) : entries.slice(0, 15)

  function setReview(id: string, status: ReviewStatus) {
    const next = { ...reviews, [id]: status }
    setReviews(next)
    try {
      localStorage.setItem(REVIEW_KEY, JSON.stringify(next))
    } catch {
      // storage unavailable
    }
  }

  const cards = [
    { label: "Penjualan hari ini", value: `${todaySales.length} · ${formatMoney(salesTotal, currency)}` },
    { label: "Penghapusan (void/clear/discard)", value: `${deletes.length} · ${formatMoney(deletedValue, currency)}` },
    { label: "Approval offline", value: String(offlineApprovals.length) },
    { label: "Shift berselisih besar", value: String(varianceShifts.length) },
  ]

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-medium">
          <TriangleAlertIcon className="size-5" /> POS Exceptions
        </h3>
        <p className="text-muted-foreground text-sm">
          Ringkasan anomali POS untuk owner — dari audit, ledger penjualan, dan histori shift perangkat ini.
          Menandai tinjauan tidak mengubah audit asli.
        </p>
      </div>
      <Separator />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <div key={card.label} className="rounded-lg border p-4">
            <p className="text-xl font-semibold tabular-nums">{card.value}</p>
            <p className="text-muted-foreground text-xs">{card.label}</p>
          </div>
        ))}
      </div>

      {flags.length > 0 ? (
        <div className="space-y-2">
          {flags.map((flag, i) => (
            <p
              key={i}
              className={
                flag.level === "tinggi"
                  ? "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
                  : "rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              }
            >
              <Badge variant={flag.level === "tinggi" ? "destructive" : "secondary"} className="mr-2">
                {flag.level === "tinggi" ? "Tinggi" : "Perlu ditinjau"}
              </Badge>
              {flag.text}
            </p>
          ))}
        </div>
      ) : (
        <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
          Tidak ada anomali POS yang terdeteksi hari ini.
        </p>
      )}

      <div className="space-y-2">
        <h4 className="text-sm font-medium">Per kasir (hari ini)</h4>
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Kasir</TableHead>
                <TableHead className="text-right">Penjualan</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Penghapusan</TableHead>
                <TableHead className="text-right">Pengecualian</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cashierRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground text-center text-sm">
                    Belum ada aktivitas POS hari ini.
                  </TableCell>
                </TableRow>
              ) : (
                cashierRows.map((row) => (
                  <TableRow key={row.username}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.sales}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(row.salesTotal, currency)}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.voids}</TableCell>
                    <TableCell className="text-right tabular-nums">{row.exceptions}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-medium">Event POS terakhir</h4>
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Tampilkan lebih sedikit" : "Tampilkan lebih banyak"}
          </Button>
        </div>
        <div className="space-y-2">
          {visibleEntries.length === 0 ? (
            <p className="text-muted-foreground text-sm">Belum ada event POS tercatat.</p>
          ) : (
            visibleEntries.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {entry.entity} · {entry.actor.name}
                    {entry.metadata?.approvalSource ? (
                      <Badge variant="outline" className="ml-2">{String(entry.metadata.approvalSource)}</Badge>
                    ) : null}
                    {reviews[entry.id] ? (
                      <Badge variant="secondary" className="ml-2">{reviews[entry.id]}</Badge>
                    ) : null}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {new Date(entry.at).toLocaleString()} — {entry.details}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => setReview(entry.id, "wajar")}>
                    Wajar
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setReview(entry.id, "tindak-lanjut")}>
                    Tindak Lanjut
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
