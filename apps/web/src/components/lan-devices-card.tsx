"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Label } from "@starter/ui/label"
import { getSession } from "@/lib/auth"
import { useTx } from "@/lib/i18n"
import { listLanDevices, loadLanDeviceId, revokeLanDevice, type LanDeviceInfo } from "@/lib/lan-role-store"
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
  const [showRevoked, setShowRevoked] = useState(false)
  const canManage = isManagerRoleName(getSession()?.role)
  const selfId = loadLanDeviceId()

  const refresh = useCallback(async () => {
    try {
      const next = await listLanDevices()
      setError(null)
      setDevices(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    let alive = true
    listLanDevices()
      .then((next) => {
        if (alive) setDevices(next)
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [])

  async function revoke(device: LanDeviceInfo) {
    if (!canManage) return
    const ok = window.confirm(
      `Cabut perangkat "${device.name}"${device.registerCode ? ` (${device.registerCode})` : ""}? Perangkat itu harus dipasangkan ulang dengan kode pairing baru.`,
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
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {devices === null && !error ? <p className="text-xs text-muted-foreground">{tx("Loading…", "Memuat…")}</p> : null}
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
                <Badge variant={d.role === "master" ? "default" : "secondary"}>{d.role === "master" ? "Master" : "Kasir"}</Badge>
                {d.registerCode ? <code className="text-xs">{d.registerCode}</code> : null}
                {isSelf ? <Badge variant="outline">{tx("This PC", "PC ini")}</Badge> : null}
                {d.revoked_at ? <Badge variant="destructive">{tx("Revoked", "Dicabut")}</Badge> : null}
                <span className="text-xs text-muted-foreground">{formatWib(d.created_at)}</span>
              </div>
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
