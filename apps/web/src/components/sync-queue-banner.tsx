"use client"

import * as React from "react"
import { AlertTriangleIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { getFailingCollections, subscribeSyncQueue } from "@/lib/sync-queue-status"
import {
  COLLECTION_SYNC_LEDGER_EVENT,
  loadCollectionSyncLedger,
  stuckLedgerEntries,
  type StuckLedgerEntry,
} from "@/lib/collection-sync-ledger"
import { useTx } from "@/lib/i18n"

const COLLECTION_LABELS: Record<string, string> = {
  inventory: "Item / barang",
  goods_receipts: "Penerimaan barang (GR)",
  purchase_orders: "Pesanan pembelian (PO)",
  stock_movements: "Mutasi stok",
  valuations: "HPP / nilai persediaan",
  vendors: "Vendor",
  members: "Member",
  customers: "Pelanggan",
}

type StuckRow = StuckLedgerEntry & { labels: string[] }

const REFRESH_MS = 30_000

function formatSince(ms: number): string {
  try {
    return new Date(ms).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
  } catch {
    return ""
  }
}

/**
 * Slave: data saved on this PC that the master has not confirmed. Lists rows stuck for more than
 * a few minutes with the master's reason (kept across restarts) and offers a manual resend.
 */
export function SyncQueueBanner() {
  const tx = useTx()
  const failing = React.useSyncExternalStore(subscribeSyncQueue, getFailingCollections, () => [])
  const slave = isLanSlaveDevice()
  const [stuck, setStuck] = React.useState<StuckRow[]>([])
  const [sending, setSending] = React.useState(false)

  React.useEffect(() => {
    if (!slave) return
    let cancelled = false
    const refresh = async () => {
      const entries = stuckLedgerEntries(loadCollectionSyncLedger(), Date.now())
      if (entries.length === 0) {
        if (!cancelled) setStuck([])
        return
      }
      const { describeLocalRows } = await import("@/lib/business-collections")
      const rows = entries.map((entry) => ({ ...entry, labels: describeLocalRows(entry.collection, entry.sampleIds) }))
      if (!cancelled) setStuck(rows)
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    const onChange = () => void refresh()
    window.addEventListener(COLLECTION_SYNC_LEDGER_EVENT, onChange)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener(COLLECTION_SYNC_LEDGER_EVENT, onChange)
    }
  }, [slave])

  const resend = async () => {
    setSending(true)
    try {
      const { resumePendingCollectionSyncs } = await import("@/lib/business-collections")
      const queued = await resumePendingCollectionSyncs({ force: true })
      toast.message(
        queued.length > 0
          ? `Dikirim ulang ke master: ${queued.map((c) => COLLECTION_LABELS[c] ?? c).join(", ")}`
          : "Tidak ada data yang bisa dikirim ulang dari PC ini.",
      )
    } finally {
      setSending(false)
    }
  }

  if (!slave || (failing.length === 0 && stuck.length === 0)) return null
  return (
    <div
      role="status"
      data-testid="sync-queue-banner"
      className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div className="min-w-0 flex-1 space-y-1">
        <p>
          {tx(
            "Data saved on this PC has not reached the master yet. It is kept and retried automatically, also after a restart.",
            "Data yang disimpan di PC ini belum sampai ke master. Data tetap tersimpan dan dikirim ulang otomatis, juga setelah aplikasi dibuka ulang.",
          )}
          {failing.length > 0 && stuck.length === 0 ? (
            <>
              {" "}
              <code className="text-xs">{failing.map((c) => COLLECTION_LABELS[c] ?? c).join(", ")}</code>
            </>
          ) : null}
        </p>
        {stuck.length > 0 ? (
          <ul className="space-y-1" data-testid="sync-queue-stuck-list">
            {stuck.map((row) => {
              const refused = row.sampleIds.map((id) => row.rowErrors[id]).find(Boolean)
              const reason = refused ?? row.lastError ?? "Belum ada jawaban dari master (master mati / jaringan putus?)."
              const more = row.overflow ? "" : row.count > row.labels.length ? ` +${row.count - row.labels.length} lainnya` : ""
              return (
                <li key={row.collection} className="text-xs">
                  <span className="font-medium">{COLLECTION_LABELS[row.collection] ?? row.collection}</span>
                  {": "}
                  {row.overflow ? "banyak perubahan" : `${row.labels.join(", ")}${more}`}
                  {" · sejak "}
                  {formatSince(row.since)}
                  <span className="block text-muted-foreground">Alasan: {reason}</span>
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>
      <Button size="sm" variant="outline" disabled={sending} onClick={() => void resend()}>
        {sending ? "Mengirim…" : "Kirim ulang"}
      </Button>
    </div>
  )
}
