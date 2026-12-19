"use client"

import { Skeleton } from "@starter/ui/skeleton"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Label } from "@starter/ui/label"
import { getSession } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import {
  ensureLanDeviceToken,
  listLanDevices,
  loadLanDeviceId,
  repairMasterDeviceToken,
  revokeLanDevice,
  setLanDeviceReplica,
  type LanDeviceInfo,
} from "@/lib/lan-role-store"
import { isManagerRoleName } from "@/lib/lan-user-session"

function formatWib(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" })} WIB`
}

/** Master: daftar perangkat LAN + cabut token slave (owner/admin/manager). */
export function LanDevicesCard() {
  const tx = useTx()
  const [devices, setDevices] = useState<LanDeviceInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [repairing, setRepairing] = useState(false)
  const [showRevoked, setShowRevoked] = useState(false)
  const canManage = isManagerRoleName(getSession()?.role)
  const selfId = loadLanDeviceId()

  const refresh = useCallback(async () => {
    try {
      await ensureLanDeviceToken({ forceValidate: true })
      const next = await listLanDevices()
      setError(null)
      setDevices(next)
    } catch (e) {
      setDevices(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function repairSidecarLink() {
    setRepairing(true)
    try {
      const token = await repairMasterDeviceToken()
      if (!token) {
        toast.error(
          tx(
            "Could not pair with local sidecar — is the Nest API running on :8787?",
            "Gagal memasang ke sidecar lokal — pastikan API Nest berjalan di :8787.",
          ),
        )
        return
      }
      toast.success(tx("Paired with local sidecar", "Terpasang ke sidecar lokal"))
      await refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setRepairing(false)
    }
  }

  async function toggleReplica(device: LanDeviceInfo) {
    if (!canManage) return
    setBusyId(device.id)
    try {
      await setLanDeviceReplica(device.id, !device.replica)
      toast.success(
        device.replica
          ? `"${device.name}" tidak lagi menjadi replika`
          : `"${device.name}" akan menyimpan salinan database untuk failover`,
      )
      await refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  async function revoke(device: LanDeviceInfo) {
    if (!canManage) return
    const ok = window.confirm(
      device.clientKind === "browser"
        ? `Cabut perangkat "${device.name}"${device.registerCode ? ` (${device.registerCode})` : ""}? Browser itu langsung keluar (logout) dan harus login lagi.`
        : `Cabut perangkat "${device.name}"${device.registerCode ? ` (${device.registerCode})` : ""}? Perangkat itu harus dipasangkan ulang dengan kode pairing baru.`,
    )
    if (!ok) return
    setBusyId(device.id)
    try {
      await revokeLanDevice(device.id)
      toast.success(`Perangkat "${device.name}" dicabut`)
      await refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  const active = (devices ?? []).filter((d) => !d.revoked_at)
  const shown = showRevoked ? (devices ?? []) : active
  const slaveCount = active.filter((d) => d.role === "slave").length

  return (
    <div className="grid gap-2 rounded-lg border p-3" data-testid="lan-devices">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>{tx("Paired devices", "Perangkat terpasang")}</Label>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowRevoked((v) => !v)}>
            {showRevoked ? tx("Hide revoked", "Sembunyikan yang dicabut") : tx("Show revoked", "Tampilkan yang dicabut")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
            {tx("Refresh", "Muat ulang")}
          </Button>
        </div>
      </div>
      {error ? (
        <div className="grid gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2">
          <p className="text-xs text-destructive">{error}</p>
          <p className="text-muted-foreground text-xs">
            {tx(
              "This PC talks to the Nest sidecar with a device token. After restarting desktop/dev the old token can be invalid — re-pair to the local sidecar.",
              "PC ini berbicara ke sidecar Nest memakai token perangkat. Setelah restart desktop/dev, token lama bisa tidak valid — pasang ulang ke sidecar lokal.",
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={repairing}
            onClick={() => void repairSidecarLink()}
          >
            {repairing
              ? tx("Pairing…", "Memasang…")
              : tx("Re-pair to local sidecar", "Pasang ulang ke sidecar lokal")}
          </Button>
        </div>
      ) : null}
      {devices === null && !error ? (
        <div className="grid gap-1.5" role="status" aria-label={tx("Loading devices", "Memuat perangkat")}>
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : null}
      {devices ? (
        <p className="text-xs text-muted-foreground">
          {tx("Active cashier PCs", "PC kasir aktif")}: {slaveCount}
        </p>
      ) : null}
      <ul className="grid gap-1">
        {shown.map((d) => {
          const isSelf = d.id === selfId
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.name}</span>
                <Badge variant={d.role === "master" ? "default" : "secondary"}>
                  {d.role === "master"
                    ? "Master"
                    : d.clientKind === "browser"
                      ? "Browser"
                      : "Kasir"}
                </Badge>
                {d.registerCode ? <code className="text-xs">{d.registerCode}</code> : null}
                {isSelf ? <Badge variant="outline">{tx("This PC", "PC ini")}</Badge> : null}
                {d.replica ? <Badge variant="outline">{tx("Failover replica", "Replika failover")}</Badge> : null}
                {d.revoked_at ? <Badge variant="destructive">{tx("Revoked", "Dicabut")}</Badge> : null}
                <span className="text-xs text-muted-foreground">{formatWib(d.created_at)}</span>
                {!d.revoked_at ? (
                  <span className="text-xs text-muted-foreground">
                    {tx("Last seen", "Terakhir terhubung")}: {d.lastSeenAt ? formatWib(d.lastSeenAt) : "-"}
                  </span>
                ) : null}
              </div>
              {!d.revoked_at && !isSelf && canManage && d.role === "slave" && d.clientKind !== "browser" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyId === d.id}
                  onClick={() => void toggleReplica(d)}
                >
                  {d.replica ? tx("Stop replica", "Hentikan replika") : tx("Make replica", "Jadikan replika")}
                </Button>
              ) : null}
              {!d.revoked_at && !isSelf && canManage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={busyId === d.id}
                  onClick={() => void revoke(d)}
                >
                  {tx("Revoke", "Cabut")}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
      {!canManage ? (
        <p className="text-xs text-muted-foreground">
          {tx("Only owner/admin/manager can revoke devices.", "Hanya owner/admin/manager yang bisa mencabut perangkat.")}
        </p>
      ) : null}
    </div>
  )
}
