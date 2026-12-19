import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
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
import { useMasterChangedTick } from "@/hooks/use-master-changed"
import { loadEntries, type AuditEntry } from "@/lib/audit-store"
import { posExceptionLabel } from "@/lib/review-reasons"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { loadRecentPosSales, type PosSaleRecord } from "@/lib/pos-sales-store"
import { loadShiftHistory } from "@/lib/pos-security-store"
import { businessDate } from "@/lib/business-day"
import { Skeleton } from "@starter/ui/skeleton"
import { ListRowsSkeleton } from "@/components/loading-skeletons"
import {
  fetchMasterExceptionData,
  fetchShiftReconcileReports,
  loadCachedStorePolicy,
  recomputeShiftReconcileOnMaster,
  type ShiftReconcileReportRow,
  type MasterClosedShift,
  type MasterPosException,
} from "@/lib/pos-master-sync"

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

function scheduleIdle(task: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  const ric = (
    window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
  ).requestIdleCallback
  if (typeof ric === "function") {
    const id = ric(task, { timeout: 1200 })
    return () => window.cancelIdleCallback?.(id)
  }
  const id = window.setTimeout(task, 0)
  return () => window.clearTimeout(id)
}

/**
 * Dashboard anomali owner: membaca audit POS + ledger penjualan + histori
 * shift, menerapkan aturan sederhana, dan memberi status tinjauan.
 * Data mentah tidak pernah diubah dari sini — hanya status tinjauan owner.
 */
export function PosExceptionsPanel() {
  const currency = loadCurrencySettings()
  // r8: toleransi selisih kas = kebijakan toko (master); kosong → selisih hanya di Z-report.
  const [tolerance] = useState(() => loadCachedStorePolicy().cashVarianceTolerance)
  const [reviews, setReviews] = useState<Record<string, ReviewStatus>>(loadReviews)
  const [showAll, setShowAll] = useState(false)
  const [todaySales, setTodaySales] = useState<PosSaleRecord[]>([])

  const entries = useMemo(() => loadEntries().filter((e) => e.module === "Point of Sale"), [])
  const shiftHistory = useMemo(() => loadShiftHistory(), [])
  // E16: data lintas register dari master (stok kurang, selisih kas, review penjualan).
  const [master, setMaster] = useState<{ exceptions: MasterPosException[]; closedShifts: MasterClosedShift[] } | null>(null)
  const [masterState, setMasterState] = useState<"loading" | "ok" | "offline">("loading")
  const masterChangedTick = useMasterChangedTick()
  useEffect(() => {
    let alive = true
    void fetchMasterExceptionData().then((data) => {
      if (!alive) return
      setMaster(data)
      setMasterState(data ? "ok" : "offline")
    })
    return () => {
      alive = false
    }
  }, [masterChangedTick])
  // Shift reconcile reports (read-only): per shift, expected cash from the complete data vs count.
  const [reconcileReports, setReconcileReports] = useState<ShiftReconcileReportRow[]>([])
  const [reportsReload, setReportsReload] = useState(0)
  const [recomputing, setRecomputing] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void fetchShiftReconcileReports().then((rows) => {
      if (alive) setReconcileReports((rows ?? []).filter((r) => r.status === "needs-review"))
    })
    return () => {
      alive = false
    }
  }, [reportsReload])
  async function recomputeReport(shiftId: string) {
    setRecomputing(shiftId)
    await recomputeShiftReconcileOnMaster(shiftId)
    setRecomputing(null)
    setReportsReload((n) => n + 1)
  }

  // Recent window + today filter after idle — avoid implying full ledger work on panel open.
  useEffect(() => {
    let cancelled = false
    const cancelIdle = scheduleIdle(() => {
      if (cancelled) return
      setTodaySales(loadRecentPosSales().filter((s) => isToday(s.completedAt)))
    })
    return () => {
      cancelled = true
      cancelIdle()
    }
  }, [])

  const todayEntries = entries.filter((e) => isToday(e.at))
  const deletes = todayEntries.filter((e) => e.action === "delete")
  const deletedValue = deletes.reduce((sum, e) => sum + amountOf(e), 0)
  const offlineApprovals = todayEntries.filter((e) => e.metadata?.approvalSource === "offline-local")
  const salesTotal = todaySales.reduce((sum, s) => sum + s.total, 0)
  // Gabungkan histori lokal + shift tertutup di master (semua register), unik per id.
  const varianceShifts = useMemo(() => {
    const byId = new Map<string, { id: string; registerCode: string; cashierName: string; variance: number; closedAt: string }>()
    for (const s of shiftHistory) {
      if (s.variance === null || s.variance === undefined) continue
      byId.set(s.id, { id: s.id, registerCode: "", cashierName: s.cashierName, variance: s.variance, closedAt: s.closedAt ?? "" })
    }
    for (const s of master?.closedShifts ?? []) {
      if (typeof s.variance !== "number") continue
      byId.set(s.id, { id: s.id, registerCode: s.registerCode ?? "", cashierName: s.cashierName ?? s.cashierUsername ?? "", variance: s.variance, closedAt: s.closedAt ?? "" })
    }
    return [...byId.values()].filter(
      (s) => tolerance !== null && Math.abs(s.variance) > tolerance && (!s.closedAt || isToday(s.closedAt)),
    )
  }, [shiftHistory, master, tolerance])
  const stockShortages = (master?.exceptions ?? []).filter((e) => e.type === "stock-shortage" && isToday(e.createdAt))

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
  for (const shift of varianceShifts) {
    flags.push({
      level: "tinggi",
      text: `Selisih kas ${formatMoney(shift.variance, currency)} pada shift ${shift.registerCode || shift.id} (${shift.cashierName}) — di atas toleransi ${formatMoney(tolerance ?? 0, currency)}.`,
    })
  }
  if (stockShortages.length > 0) {
    const names = [...new Set(stockShortages.map((e) => e.name ?? "?"))].slice(0, 5).join(", ")
    flags.push({
      level: "tinjau",
      text: `${stockShortages.length} penjualan melebihi stok sistem (${names}) — cek fisik/GR, stok tercatat minus.`,
    })
  }
  for (const s of (master?.closedShifts ?? []).filter((row) => row.status === "needs-count")) {
    flags.push({
      level: "tinggi",
      text: `Shift ${s.id} (${s.registerCode ?? "-"}, ${s.cashierName ?? s.cashierUsername ?? "-"}) dibuat otomatis dari nota offline — perlu hitung kas; selisih belum diketahui (bukan nol).`,
    })
  }
  if (reconcileReports.length > 0) {
    flags.push({
      level: "tinggi",
      text: `${reconcileReports.length} shift berbeda antara PC kasir dan master — data tidak diubah, tinjau laporan rekonsiliasi di bawah.`,
    })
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
    { label: "Persetujuan offline", value: String(offlineApprovals.length) },
    { label: "Shift berselisih besar", value: String(varianceShifts.length) },
    { label: "Stok kurang saat jual", value: String(stockShortages.length) },
  ]

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-medium">
          <TriangleAlertIcon className="size-5" /> Pengecualian POS
        </h3>
        <p className="text-muted-foreground text-sm">
          Ringkasan anomali POS untuk owner — dari audit, ledger penjualan, histori shift, dan exception master
          (semua register). Menandai tinjauan tidak mengubah audit asli.
          {masterState === "offline" ? " Master tidak terjangkau — hanya data perangkat ini." : ""}
        </p>
        <p className="text-sm">
          <Link to="/sales/shifts" className="text-primary underline-offset-4 hover:underline">
            Buka riwayat shift lengkap (selisih kas per shift) →
          </Link>
        </p>
      </div>
      <Separator />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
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

      {reconcileReports.length > 0 ? (
        <div className="space-y-2" data-testid="pos-shift-reconcile">
          <h4 className="text-sm font-medium">Rekonsiliasi shift kasir vs master (hanya laporan)</h4>
          {reconcileReports.map((row) => {
            const r = row.report
            return (
              <div key={row.id} className="space-y-1 rounded-lg border border-amber-300 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    <Badge variant="secondary" className="mr-2">{r.state === "tutup" ? "Tutup" : "Gantung"}</Badge>
                    {row.shiftId} · {row.registerCode ?? "-"} · {row.cashierUsername ?? "-"}
                  </p>
                  <Button type="button" size="sm" variant="outline" disabled={recomputing === row.shiftId} onClick={() => void recomputeReport(row.shiftId)}>
                    Hitung ulang
                  </Button>
                </div>
                <p className="text-muted-foreground">
                  Kas diharapkan saat tutup {formatMoney(r.expectedAtClose, currency)} · data lengkap {formatMoney(r.expectedFull, currency)} ·
                  selisih terhadap data lengkap {formatMoney(r.gapVsComplete, currency)}
                </p>
                <p className="text-muted-foreground">
                  {r.countedCash === null
                    ? "Belum ada hitungan kas (shift gantung, tutup tetap oleh kasir dengan hitung kas)."
                    : `Hitungan kas ${formatMoney(r.countedCash, currency)} (${r.countedFrom === "slave" ? "PC kasir" : "master"}, tidak diubah) · selisih ${formatMoney(r.varianceFull ?? 0, currency)}`}
                </p>
                {r.causes.length > 0 ? (
                  <ul className="list-disc pl-5">
                    {r.causes.slice(0, 20).map((c) => (
                      <li key={`${c.kind}-${c.id}`}>
                        {c.label} · {formatMoney(c.cashEffect, currency)}
                        {c.late ? " · terlambat" : ""}
                        {c.conflict ? " · nilai berbeda di kedua sisi" : ""}
                        {c.source === "slave-only" ? " · belum ada di master" : c.source === "master-only" ? " · hanya di master" : ""}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )
          })}
        </div>
      ) : null}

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

function exceptionText(e: MasterPosException, currency: ReturnType<typeof loadCurrencySettings>): string {
  if (e.type === "cash-variance") {
    return e.message ?? `Selisih kas ${formatMoney(Number(e.variance ?? 0), currency)} (shift ${e.registerCode ?? e.shiftId ?? "-"})`
  }
  if (e.type === "stock-shortage") {
    const costNote =
      e.recordedNegative === false
        ? " · HPP perkiraan (harga beli terakhir)"
        : e.recordedNegative === true
          ? " · stok tercatat minus"
          : ""
    return `Stok kurang saat jual: ${e.name ?? "-"} kurang ${e.shortBy ?? "?"}${costNote}${e.saleNo ? ` · ${e.saleNo}` : ""}`
  }
  if (e.type === "clock-skew") {
    return (e as { message?: string }).message ?? `Jam perangkat kasir lebih cepat dari PC master${e.saleNo ? ` · ${e.saleNo}` : ""}`
  }
  const message = (e as { message?: unknown }).message
  if (typeof message === "string" && message.trim()) return message
  return `${posExceptionLabel(e.type)}${e.saleNo ? ` · ${e.saleNo}` : ""}`
}

/**
 * E16: kartu di Inbox Persetujuan — exception POS terbuka dari master (selisih kas,
 * stok kurang, review penjualan) agar owner tidak harus membuka Pengaturan.
 */
export function PosExceptionInboxCard() {
  const currency = loadCurrencySettings()
  const [data, setData] = useState<MasterPosException[] | null>(null)
  const [offline, setOffline] = useState(false)
  const masterChangedTick = useMasterChangedTick()
  useEffect(() => {
    let alive = true
    void fetchMasterExceptionData()
      // A rejected fetch counts as offline instead of leaving the card loading forever.
      .catch(() => null)
      .then((res) => {
        if (!alive) return
        setOffline(!res)
        setData((res?.exceptions ?? []).filter((e) => (e.status ?? "open") === "open"))
      })
    return () => {
      alive = false
    }
  }, [masterChangedTick])
  const rows = (data ?? []).slice(0, 20)
  return (
    <div className="space-y-3 rounded-lg border p-4" data-testid="inbox-pos-exceptions">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <TriangleAlertIcon className="size-4" /> Pengecualian POS perlu ditinjau
          {data === null ? (
            <Skeleton className="h-5 w-7 rounded-full" />
          ) : (
            <Badge variant={rows.length ? "destructive" : "secondary"}>{data.length}</Badge>
          )}
        </h3>
        <Button type="button" size="sm" variant="outline" asChild>
          <Link to="/settings?tab=pos-exceptions">Buka Pengecualian POS</Link>
        </Button>
      </div>
      {data === null ? (
        <ListRowsSkeleton rows={3} />
      ) : offline ? (
        <p className="text-muted-foreground text-sm">Master tidak terjangkau — exception POS belum bisa dimuat.</p>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Tidak ada exception POS terbuka.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {rows.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
              <span className="min-w-0 truncate">
                <Badge variant={e.type === "cash-variance" ? "destructive" : "secondary"} className="mr-2">
                  {posExceptionLabel(e.type)}
                </Badge>
                {exceptionText(e, currency)}
              </span>
              <span className="text-muted-foreground text-xs">{new Date(e.createdAt).toLocaleString("id-ID")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
