"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"
import { resetKitDataClient } from "@/lib/kit-data-client"
import {
  LAN_ROLE_EVENT,
  loadLanMasterHost,
  persistLanMasterHost,
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
} from "@/lib/lan-role-store"

export function LanRoleSettingsPanel() {
  const tx = useTx()
  const [host, setHost] = useState(() => loadLanMasterHost())
  const [role, setRole] = useState(() => resolveLanDeviceRole())
  const [apiPreview, setApiPreview] = useState(() => resolveLanApiBaseUrl())

  useEffect(() => {
    const refresh = () => {
      setHost(loadLanMasterHost())
      setRole(resolveLanDeviceRole())
      setApiPreview(resolveLanApiBaseUrl())
    }
    window.addEventListener(LAN_ROLE_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(LAN_ROLE_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  function save() {
    if (!persistLanMasterHost(host)) {
      toast.error(tx("Could not save", "Gagal menyimpan"))
      return
    }
    resetKitDataClient()
    const nextRole = resolveLanDeviceRole(host.trim())
    setRole(nextRole)
    setApiPreview(resolveLanApiBaseUrl())
    toast.success(
      nextRole === "slave"
        ? tx("This device is a LAN slave", "Perangkat ini berperan sebagai slave LAN")
        : tx("This device is the LAN master", "Perangkat ini berperan sebagai master LAN"),
    )
  }

  function clearAsMaster() {
    setHost("")
    persistLanMasterHost("")
    resetKitDataClient()
    setRole("master")
    setApiPreview(null)
    toast.success(tx("Cleared — this device is master", "Dikosongkan — perangkat ini master"))
  }

  return (
    <div className="grid max-w-xl gap-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">
          {tx("LAN role (master / slave)", "Peran LAN (master / slave)")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {tx(
            "One app build for all devices. Leave master IP empty to run as master; enter the master's LAN IP to run as slave.",
            "Satu build untuk semua perangkat. Kosongkan IP master untuk jadi master; isi IP LAN master untuk jadi slave.",
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{tx("Current role", "Peran saat ini")}</span>
        <Badge variant={role === "master" ? "default" : "secondary"}>
          {role === "master" ? "Master" : "Slave"}
        </Badge>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="lan-master-host">
          {tx("Master IP / host (empty = this device is master)", "IP / host master (kosong = perangkat ini master)")}
        </Label>
        <Input
          id="lan-master-host"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="192.168.1.10"
          className="font-mono"
          autoComplete="off"
        />
        <p className="text-xs text-muted-foreground">
          {tx(
            "Optional port: 192.168.1.10:8787. Saved only on this device.",
            "Port opsional: 192.168.1.10:8787. Disimpan hanya di perangkat ini.",
          )}
        </p>
        {apiPreview ? (
          <p className="text-xs text-muted-foreground tabular-nums">
            API: {apiPreview}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={save}>
          {tx("Save", "Simpan")}
        </Button>
        <Button type="button" variant="outline" onClick={clearAsMaster}>
          {tx("Clear (become master)", "Kosongkan (jadi master)")}
        </Button>
      </div>
    </div>
  )
}
