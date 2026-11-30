import { useEffect, useState } from "react"
import { POS_OUTBOX_EVENT, posOutboxPendingCount } from "@/lib/pos-master-sync"
import {
  describeOutboxBlocker,
  loadOutboxFailureSummary,
  outboxReasonAdvice,
  outboxReasonLabel,
  POS_OUTBOX_FAILURE_EVENT,
} from "@/lib/pos-outbox-failure-log"

function formatTime(iso: string | null): string {
  if (!iso) return "-"
  const at = new Date(iso)
  return Number.isNaN(at.getTime())
    ? "-"
    : at.toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
}

/**
 * Why the POS queue is not reaching the master (Pengaturan → Peran LAN → Sinkronisasi data).
 * Reads the device-local failure log written by flushPosOutbox.
 */
export function OutboxFailureNotice() {
  const [pending, setPending] = useState(() => posOutboxPendingCount())
  const [summary, setSummary] = useState(() => loadOutboxFailureSummary())
  useEffect(() => {
    const refresh = () => {
      setPending(posOutboxPendingCount())
      setSummary(loadOutboxFailureSummary())
    }
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_FAILURE_EVENT, refresh)
    return () => {
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_FAILURE_EVENT, refresh)
    }
  }, [])
  if (pending === 0) return null
  const blocker = summary.blocker
  if (!blocker && summary.reasons.length === 0) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="lan-outbox-failure-none">
        Belum ada catatan kegagalan kirim. Tekan Sync sekarang untuk mencoba dan mencatat alasannya.
      </p>
    )
  }
  return (
    <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-sm" data-testid="lan-outbox-failure">
      <p className="font-medium">Antrean tertahan — alasan dari pengiriman terakhir</p>
      {blocker ? (
        <>
          <p data-testid="lan-outbox-failure-blocker">{describeOutboxBlocker(blocker)}</p>
          <p className="text-xs text-muted-foreground">
            Terakhir dicoba {formatTime(blocker.at)}. {outboxReasonAdvice(blocker.reason)}
          </p>
        </>
      ) : null}
      {summary.reasons.length > 0 ? (
        <ul className="list-disc pl-5 text-xs text-muted-foreground" data-testid="lan-outbox-failure-reasons">
          {summary.reasons.slice(0, 5).map((r) => (
            <li key={`${r.reason}-${r.status ?? ""}`}>
              {outboxReasonLabel(r.reason, r.status)}: {r.count} item
              {r.message ? ` — ${r.message}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Kiriman terakhir yang berhasil: {formatTime(summary.lastSuccessAt)}. Tidak ada nota yang dibuang; item tertahan
        dikirim ulang otomatis.
      </p>
    </div>
  )
}
