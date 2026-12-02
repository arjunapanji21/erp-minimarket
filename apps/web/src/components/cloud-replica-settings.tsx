"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"

type PushStatus = {
  lastSuccessAt: string | null
  lastError: string | null
  failures: number
  failingSince: string | null
  stalled: string | null
}

type CloudReplicaConfig = {
  enabled: boolean
  pushUrl: string
  hasToken: boolean
  pendingRestart: boolean
  status: PushStatus | null
}

const EMPTY: CloudReplicaConfig = { enabled: false, pushUrl: "", hasToken: false, pendingRestart: false, status: null }

function formatAt(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString("id-ID")
}

/** Cloud replica sender settings (desktop master only). The token is never read back. Saving does not restart the service. */
export function CloudReplicaSettings() {
  const tx = useTx()
  const [cfg, setCfg] = useState<CloudReplicaConfig>(EMPTY)
  const [token, setToken] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core")
        setCfg(await invoke<CloudReplicaConfig>("get_cloud_replica_config"))
      } catch {
        /* bukan desktop */
      }
    })()
  }, [])

  async function onSave() {
    setBusy(true)
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const saved = await invoke<CloudReplicaConfig>("set_cloud_replica_config", {
        input: { enabled: cfg.enabled, pushUrl: cfg.pushUrl, token: token || null },
      })
      setCfg(saved)
      setToken("")
      toast.success(
        tx(
          "Cloud replica settings saved. They apply the next time the service starts.",
          "Pengaturan replika cloud tersimpan. Berlaku saat layanan dijalankan berikutnya.",
        ),
      )
    } catch (error) {
      toast.error(typeof error === "string" ? error : error instanceof Error ? error.message : "Gagal menyimpan")
    } finally {
      setBusy(false)
    }
  }

  const s = cfg.status
  const lastSent = formatAt(s?.lastSuccessAt ?? null)

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg((p) => ({ ...p, enabled: e.target.checked }))} />
        {tx("Send changes to the cloud replica (background)", "Kirim perubahan ke replika cloud (di latar belakang)")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>{tx("Endpoint address", "Alamat endpoint")}</Label>
          <Input
            value={cfg.pushUrl}
            onChange={(e) => setCfg((p) => ({ ...p, pushUrl: e.target.value }))}
            placeholder="https://…/api/v1/store-replica"
          />
        </div>
        <div className="space-y-1">
          <Label>{tx("Store sync token", "Token sinkron toko")}</Label>
          <Input
            type="password"
            autoComplete="new-password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={cfg.hasToken ? tx("Saved — leave empty to keep", "Tersimpan — kosongkan untuk mempertahankan") : "lkrp_…"}
          />
        </div>
      </div>

      {cfg.enabled || s ? (
        <div className="space-y-1 rounded-md border p-3 text-sm">
          <p>
            {tx("Last sent", "Terakhir terkirim")}: {lastSent ?? tx("never", "belum pernah")}
          </p>
          {s?.stalled ? (
            <p className="text-destructive">
              {tx("Sending is stuck", "Pengiriman macet")}: {s.stalled}
            </p>
          ) : s?.lastError ? (
            <p className="text-muted-foreground">
              {tx("Last attempt failed", "Percobaan terakhir gagal")}: {s.lastError} ({s.failures}×) —{" "}
              {tx("retried automatically", "dicoba ulang otomatis")}
            </p>
          ) : null}
        </div>
      ) : null}

      {cfg.pendingRestart ? (
        <p className="text-sm text-amber-600 dark:text-amber-400">
          {tx(
            "Saved changes are not active yet. They apply after the service restarts: close and reopen this app when no cashier is serving (e.g. after closing the store).",
            "Perubahan tersimpan belum aktif. Berlaku setelah layanan dijalankan ulang: tutup lalu buka ulang aplikasi ini saat kasir tidak melayani (mis. setelah toko tutup).",
          )}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        {tx(
          "Saving does not interrupt cashiers. If the cloud is unreachable, sales continue and sending is retried later.",
          "Menyimpan tidak mengganggu kasir. Bila cloud tidak terjangkau, penjualan tetap jalan dan pengiriman dicoba ulang nanti.",
        )}
      </p>
      <Button type="button" disabled={busy} onClick={() => void onSave()}>
        {tx("Save", "Simpan")}
      </Button>
    </div>
  )
}
