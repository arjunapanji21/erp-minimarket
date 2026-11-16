"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"
import { isDesktopRuntime } from "@/lib/save-blob"
import { LAN_MASTER_HOST_KEY, clearLanDeviceCredentials } from "@/lib/lan-role-store"
import {
  getReplicaStatus,
  lastReplicaError,
  promoteReplicaToMaster,
  runReplicaSyncNow,
  type ReplicaGeneration,
} from "@/lib/replica-sync"

const CONFIRM_WORD = "FAILOVER"

function formatWhen(secs: number): string {
  return new Date(secs * 1000).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB"
}

/** Slave desktop: salinan database master untuk failover (#116). Promosi hanya atas perintah operator. */
export function ReplicaFailoverPanel() {
  const tx = useTx()
  const [latest, setLatest] = useState<ReplicaGeneration | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(lastReplicaError())
  const [confirm, setConfirm] = useState("")
  const [promoteOpen, setPromoteOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      const status = await getReplicaStatus()
      setLatest(status.generations[0] ?? null)
    } catch {
      setLatest(null)
    }
  }, [])

  useEffect(() => {
    if (isDesktopRuntime()) void load()
  }, [load])

  if (!isDesktopRuntime()) return null

  async function syncNow() {
    setBusy(true)
    try {
      const out = await runReplicaSyncNow()
      setError(null)
      toast.success(out.status === "fresh" ? tx("Copy is already up to date", "Salinan sudah terbaru") : tx("Copy downloaded", "Salinan terunduh"))
      await load()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function promote() {
    if (confirm.trim().toUpperCase() !== CONFIRM_WORD) return
    setBusy(true)
    try {
      await promoteReplicaToMaster()
      // Peran sekarang master: buang alamat/token master lama lalu muat ulang agar UI memakai sidecar lokal.
      try {
        localStorage.removeItem(LAN_MASTER_HOST_KEY)
      } catch {
        /* ignore */
      }
      clearLanDeviceCredentials()
      toast.success(tx("This PC is becoming the master. Reloading…", "PC ini menjadi master. Memuat ulang…"))
      setTimeout(() => window.location.reload(), 1500)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border p-3" data-testid="replica-failover">
      <Label>{tx("Failover copy of master database", "Salinan database master untuk failover")}</Label>
      <p className="text-xs text-muted-foreground">
        {tx(
          "The master must mark this PC as a replica. The copy refreshes every ~20 minutes while the master is reachable.",
          "Master harus menandai PC ini sebagai replika. Salinan diperbarui tiap ~20 menit selama master terjangkau.",
        )}
      </p>
      {latest ? (
        <p className="text-xs">
          {tx("Latest copy", "Salinan terbaru")}: {formatWhen(latest.fetchedAt)} · {(latest.bytes / 1_048_576).toFixed(1)} MB · epoch {latest.epoch}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{tx("No copy yet.", "Belum ada salinan.")}</p>
      )}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void syncNow()}>
          {tx("Sync copy now", "Sinkron salinan sekarang")}
        </Button>
        {latest ? (
          <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => setPromoteOpen((v) => !v)}>
            {tx("Make this PC the master…", "Jadikan PC ini master…")}
          </Button>
        ) : null}
      </div>
      {promoteOpen && latest ? (
        <div className="grid gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2">
          <p className="text-xs">
            {tx(
              "Only do this if the old master is dead and will not be used again. Sales after the last copy (",
              "Lakukan hanya bila master lama mati dan tidak dipakai lagi. Transaksi setelah salinan terakhir (",
            )}
            {formatWhen(latest.fetchedAt)}
            {tx(
              ") that exist only on the old master will be missing. Other cashier PCs must then be re-paired to this PC.",
              ") yang hanya ada di master lama tidak akan ikut. PC kasir lain lalu harus diarahkan ke PC ini.",
            )}
          </p>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={tx(`Type ${CONFIRM_WORD}`, `Ketik ${CONFIRM_WORD}`)} autoComplete="off" />
          <Button type="button" size="sm" variant="destructive" disabled={busy || confirm.trim().toUpperCase() !== CONFIRM_WORD} onClick={() => void promote()}>
            {tx("Promote to master", "Promosikan jadi master")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
