import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { useTx } from "@/lib/i18n"
import { checkFailoverResend, runFailoverResend, type FailoverResendCheck, type FailoverResendResult } from "@/lib/pos-master-sync"

/**
 * Pemulihan setelah failover (docs/runbook-failover.md): cek jurnal "sent" 7 hari terhadap master, lalu kirim ulang
 * yang belum ada. Hanya untuk klien jarak jauh (PC kasir slave / browser); pemanggil tidak menampilkannya di PC master.
 */
export function FailoverResendControl() {
  const tx = useTx()
  const [busy, setBusy] = useState(false)
  const [check, setCheck] = useState<FailoverResendCheck | null>(null)
  const [result, setResult] = useState<FailoverResendResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const runCheck = async () => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setCheck(await checkFailoverResend())
    } catch (e) {
      setCheck(null)
      setError(e instanceof Error ? e.message : tx("Master unreachable", "Master tidak terjangkau"))
    } finally {
      setBusy(false)
    }
  }

  const runResend = async () => {
    if (!check || check.missing === 0) return
    setBusy(true)
    setError(null)
    try {
      const outcome = await runFailoverResend(check.opIds)
      setResult(outcome)
      setCheck(null)
      if (outcome.rejected > 0) toast.error(tx(`${outcome.rejected} transaction(s) rejected by the master (kept in the rejected queue).`, `${outcome.rejected} transaksi ditolak master (tersimpan di antrean ditolak).`))
      else toast.success(tx(`${outcome.delivered} transaction(s) accepted by the master.`, `${outcome.delivered} transaksi diterima master.`))
    } catch (e) {
      setError(e instanceof Error ? e.message : tx("Resend failed", "Gagal mengirim ulang"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border p-3" data-testid="failover-resend">
      <p className="text-sm text-muted-foreground">
        {tx(
          "After the master was restored from a copy (failover), check the last 7 days of transactions this device sent and resend those the master does not have. Safe to repeat: the master ignores transactions it already has.",
          "Setelah master dipulihkan dari salinan (failover), periksa transaksi 7 hari terakhir yang pernah terkirim dari perangkat ini dan kirim ulang yang belum ada di master. Aman diulang: master mengabaikan transaksi yang sudah ada.",
        )}
      </p>
      <Button type="button" size="sm" variant="outline" className="w-fit" disabled={busy} onClick={() => void runCheck()} data-testid="failover-resend-check">
        {busy && !check ? tx("Checking…", "Memeriksa…") : tx("Resend transactions missing on the master", "Kirim ulang transaksi yang belum ada di master")}
      </Button>
      {check ? (
        <div className="grid gap-2" data-testid="failover-resend-preview">
          <p className="text-sm">
            {check.missing === 0
              ? tx(`Checked ${check.checked} transaction(s): all are on the master.`, `Diperiksa ${check.checked} transaksi: semuanya sudah ada di master.`)
              : tx(
                  `Checked ${check.checked} transaction(s): ${check.missing} missing on the master (${check.summary}).`,
                  `Diperiksa ${check.checked} transaksi: ${check.missing} belum ada di master (${check.summary}).`,
                )}
            {check.skippedOld > 0
              ? tx(` ${check.skippedOld} older than 7 days were not checked.`, ` ${check.skippedOld} transaksi lebih dari 7 hari tidak diperiksa.`)
              : ""}
          </p>
          {check.missing > 0 ? (
            <Button type="button" size="sm" className="w-fit" disabled={busy} onClick={() => void runResend()} data-testid="failover-resend-run">
              {busy ? tx("Sending…", "Mengirim…") : tx(`Send ${check.missing} transaction(s) now`, `Kirim ${check.missing} transaksi sekarang`)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {result ? (
        <p className="text-sm" data-testid="failover-resend-result">
          {tx(`Resent ${result.requeued}: ${result.delivered} accepted by the master`, `Dikirim ulang ${result.requeued}: ${result.delivered} diterima master`)}
          {result.waiting > 0
            ? tx(`, ${result.waiting} still queued (sent automatically when the master is reachable)`, `, ${result.waiting} masih antre (dikirim otomatis saat master terhubung)`)
            : ""}
          {result.rejected > 0
            ? tx(`, ${result.rejected} rejected by the master (not discarded; see the rejected queue)`, `, ${result.rejected} ditolak master (tidak dibuang; lihat antrean ditolak)`)
            : ""}
          .
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" data-testid="failover-resend-error">
          {error}. {tx("Nothing was changed; try again when the master is reachable.", "Tidak ada yang diubah; coba lagi saat master terhubung.")}
        </p>
      ) : null}
    </div>
  )
}
