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
  loadLanDeviceId,
  loadLanDeviceToken,
  loadLanMasterHost,
  pairWithMaster,
  persistLanMasterHost,
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
  resolveMasterPairingCode,
} from "@/lib/lan-role-store"
import {
  clearPosOutboxDeadLetters,
  POS_OUTBOX_EVENT,
  posOutboxDeadCount,
  posOutboxPendingCount,
  retryPosOutboxFlush,
} from "@/lib/pos-master-sync"

export function LanRoleSettingsPanel() {
  const tx = useTx()
  const [host, setHost] = useState(() => loadLanMasterHost())
  const [role, setRole] = useState(() => resolveLanDeviceRole())
  const [apiPreview, setApiPreview] = useState(() => resolveLanApiBaseUrl())
  const [pairingCode, setPairingCode] = useState("")
  const [slaveCode, setSlaveCode] = useState("")
  const [slaveName, setSlaveName] = useState("Kasir")
  const [paired, setPaired] = useState(() => Boolean(loadLanDeviceToken()))
  const [busy, setBusy] = useState(false)
  const [sidecarHealth, setSidecarHealth] = useState<string | null>(null)
  const [outboxPending, setOutboxPending] = useState(() => posOutboxPendingCount())
  const [outboxDead, setOutboxDead] = useState(() => posOutboxDeadCount())

  useEffect(() => {
    const refresh = () => {
      setHost(loadLanMasterHost())
      setRole(resolveLanDeviceRole())
      setApiPreview(resolveLanApiBaseUrl())
      setPaired(Boolean(loadLanDeviceToken()))
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
    }
    window.addEventListener(LAN_ROLE_EVENT, refresh)
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(LAN_ROLE_EVENT, refresh)
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  useEffect(() => {
    if (role !== "master") {
      setPairingCode("")
      return
    }
    let cancelled = false
    void resolveMasterPairingCode().then((code) => {
      if (!cancelled) setPairingCode(code)
    })
    return () => {
      cancelled = true
    }
  }, [role])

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
    setApiPreview(resolveLanApiBaseUrl())
    toast.success(tx("Cleared — this device is master", "Dikosongkan — perangkat ini master"))
  }

  async function copyPairingCode() {
    if (!pairingCode) return
    try {
      await navigator.clipboard.writeText(pairingCode)
      toast.success(tx("Pairing code copied", "Kode pairing disalin"))
    } catch {
      toast.message(pairingCode)
    }
  }

  async function checkSidecarHealth() {
    setBusy(true)
    setSidecarHealth(null)
    try {
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        const { invoke } = await import("@tauri-apps/api/core")
        const body = await invoke<{ status?: string; time?: string }>("get_sidecar_health")
        const label = body?.status === "ok"
          ? tx("Sidecar OK", "Sidecar OK") + (body.time ? ` · ${body.time}` : "")
          : JSON.stringify(body)
        setSidecarHealth(label)
        toast.success(label)
      } else {
        const base = resolveLanApiBaseUrl() ?? "http://127.0.0.1:8787"
        const res = await fetch(`${base}/health`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = (await res.json()) as { status?: string; time?: string }
        const label = tx("API OK", "API OK") + (body.time ? ` · ${body.time}` : "")
        setSidecarHealth(label)
        toast.success(label)
      }
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : tx("Sidecar / API unreachable", "Sidecar / API tidak terjangkau")
      setSidecarHealth(msg)
      toast.error(msg)
    } finally {
      setBusy(false)
    }
  }

  async function pairSlave() {
    if (!slaveCode.trim()) {
      toast.error(tx("Enter the pairing code from the master", "Masukkan kode pairing dari master"))
      return
    }
    setBusy(true)
    try {
      await pairWithMaster({ code: slaveCode, name: slaveName })
      resetKitDataClient()
      try {
        const { hydrateAllBusinessCollections } = await import("@/lib/business-collections")
        await hydrateAllBusinessCollections()
      } catch {
        /* hydrate best-effort — login bisa refresh auth lagi */
      }
      setPaired(true)
      toast.success(
        tx("Paired with master", "Berhasil dipasangkan ke master") +
          (loadLanDeviceId() ? ` · ${loadLanDeviceId()}` : ""),
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Pairing failed", "Pairing gagal"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid max-w-xl gap-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">
          {tx("LAN role (master / slave)", "Peran LAN (master / slave)")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {tx(
            "One outlet, one master PC, N cashier slaves. Leave master IP empty on the master; enter the master’s LAN IP on each slave, then pair with the code shown on the master.",
            "Satu outlet, satu PC master, N kasir slave. Kosongkan IP master di PC master; isi IP LAN master di setiap slave, lalu pair dengan kode yang tampil di master.",
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{tx("Current role", "Peran saat ini")}</span>
        <Badge variant={role === "master" ? "default" : "secondary"}>
          {role === "master" ? "Master" : "Slave"}
        </Badge>
        {paired ? (
          <Badge variant="outline">{tx("Paired", "Terpasang")}</Badge>
        ) : role === "slave" ? (
          <Badge variant="destructive">{tx("Not paired", "Belum pair")}</Badge>
        ) : null}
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

      <div className="grid gap-2 rounded-lg border p-3">
        <Label>{tx("POS sync outbox", "Outbox sync POS")}</Label>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={outboxPending > 0 ? "secondary" : "outline"}>
            {tx("Pending", "Menunggu")}: {outboxPending}
          </Badge>
          <Badge variant={outboxDead > 0 ? "destructive" : "outline"}>
            {tx("Dead letter", "Gagal permanen")}: {outboxDead}
          </Badge>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              retryPosOutboxFlush()
              setOutboxPending(posOutboxPendingCount())
              setOutboxDead(posOutboxDeadCount())
              toast.message(tx("Flush requested", "Flush outbox diminta"))
            }}
          >
            {tx("Retry flush", "Coba sync lagi")}
          </Button>
          {outboxDead > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                clearPosOutboxDeadLetters()
                setOutboxDead(0)
                toast.message(tx("Dead letters cleared", "Dead letter dibersihkan"))
              }}
            >
              {tx("Clear dead letters", "Hapus dead letter")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Failed permanent items (4xx) are skipped so later sales can sync. Retry after fixing the cause.",
            "Item gagal permanen (4xx) dilewati agar penjualan berikutnya tetap sync. Retry setelah penyebab diperbaiki.",
          )}
        </p>
      </div>

      {role === "master" ? (
        <div className="grid gap-3">
          <div className="grid gap-2 rounded-lg border p-3">
            <Label>{tx("Nest sidecar (SoT)", "Sidecar Nest (SoT)")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void checkSidecarHealth()}
              >
                {tx("Check /health", "Cek /health")}
              </Button>
              {sidecarHealth ? (
                <span className="text-xs text-muted-foreground tabular-nums">{sidecarHealth}</span>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Master must keep the Nest sidecar running (KIT_API_ENTRY or bundled api/main.js + Node on PATH).",
                "Master wajib menjalankan sidecar Nest (KIT_API_ENTRY atau api/main.js terbundel + Node di PATH).",
              )}
            </p>
          </div>
          <div className="grid gap-2 rounded-lg border p-3">
            <Label>{tx("Slave pairing code", "Kode pairing slave")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <code className="bg-muted rounded-md px-3 py-2 font-mono text-sm tracking-widest">
                {pairingCode || "……"}
              </code>
              <Button type="button" size="sm" variant="outline" disabled={!pairingCode} onClick={() => void copyPairingCode()}>
                {tx("Copy", "Salin")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Share this code only on the store LAN. Slaves must enter it once under Settings → LAN Role. Restart the desktop app after changing KIT_PAIRING_CODE.",
                "Bagikan kode ini hanya di LAN toko. Slave memasukkannya sekali di Settings → Peran LAN. Restart app desktop setelah mengubah KIT_PAIRING_CODE.",
              )}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 rounded-lg border p-3">
          <div className="grid gap-2">
            <Label htmlFor="lan-slave-name">{tx("This device name", "Nama perangkat ini")}</Label>
            <Input
              id="lan-slave-name"
              value={slaveName}
              onChange={(e) => setSlaveName(e.target.value)}
              placeholder="Kasir-2"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="lan-slave-code">{tx("Pairing code from master", "Kode pairing dari master")}</Label>
            <Input
              id="lan-slave-code"
              value={slaveCode}
              onChange={(e) => setSlaveCode(e.target.value.replace(/\s/g, ""))}
              className="font-mono tracking-widest"
              placeholder="12345678"
              autoComplete="off"
            />
          </div>
          <Button type="button" disabled={busy} onClick={() => void pairSlave()}>
            {busy
              ? tx("Pairing…", "Memasangkan…")
              : paired
                ? tx("Re-pair with master", "Pair ulang ke master")
                : tx("Pair with master", "Pasangkan ke master")}
          </Button>
        </div>
      )}
    </div>
  )
}
