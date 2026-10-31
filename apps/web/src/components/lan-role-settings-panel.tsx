"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"
import { LanDevicesCard } from "@/components/lan-devices-card"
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
  createSlavePairingCode,
} from "@/lib/lan-role-store"
import {
  clearPosOutboxDeadLetters,
  POS_OUTBOX_EVENT,
  posOutboxDeadCount,
  posOutboxPendingCount,
  requeuePosDeadLetters,
  retryPosOutboxFlush,
} from "@/lib/pos-master-sync"
import {
  checkStoreSyncHealth,
  forceFullResyncFromMaster,
  type StoreSyncHealth,
} from "@/lib/live-refresh"

export function LanRoleSettingsPanel() {
  const tx = useTx()
  const [host, setHost] = useState(() => loadLanMasterHost())
  const [role, setRole] = useState(() => resolveLanDeviceRole())
  const [apiPreview, setApiPreview] = useState(() => resolveLanApiBaseUrl())
  const [pairingCode, setPairingCode] = useState("")
  const [pairingExpiresAt, setPairingExpiresAt] = useState<string | null>(null)
  const [slaveCode, setSlaveCode] = useState("")
  const [slaveName, setSlaveName] = useState("Kasir")
  const [paired, setPaired] = useState(() => Boolean(loadLanDeviceToken()))
  const [busy, setBusy] = useState(false)
  const [resyncBusy, setResyncBusy] = useState(false)
  const [publishBusy, setPublishBusy] = useState(false)
  const [sidecarHealth, setSidecarHealth] = useState<string | null>(null)
  const [masterAddresses, setMasterAddresses] = useState<string[]>([])
  const [outboxPending, setOutboxPending] = useState(() => posOutboxPendingCount())
  const [outboxDead, setOutboxDead] = useState(() => posOutboxDeadCount())
  const [storeHealth, setStoreHealth] = useState<StoreSyncHealth | null>(null)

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
      setPairingExpiresAt(null)
      return
    }
    // Tampilkan IP LAN master tanpa harus klik — kasir perlu IP ini saat pairing.
    void checkSidecarHealth(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role])

  useEffect(() => {
    if (!paired && role === "slave") {
      setStoreHealth(null)
      return
    }
    if (role !== "slave" && role !== "master") return
    let cancelled = false
    const refresh = () => {
      void checkStoreSyncHealth().then((health) => {
        if (!cancelled) setStoreHealth(health)
      })
    }
    refresh()
    window.addEventListener("starter:catalog-resync", refresh)
    window.addEventListener("starter:inventory-updated", refresh)
    window.addEventListener("starter:pos-sales-updated", refresh)
    return () => {
      cancelled = true
      window.removeEventListener("starter:catalog-resync", refresh)
      window.removeEventListener("starter:inventory-updated", refresh)
      window.removeEventListener("starter:pos-sales-updated", refresh)
    }
  }, [role, paired])

  async function generatePairingCode() {
    setBusy(true)
    try {
      const result = await createSlavePairingCode()
      setPairingCode(result.code)
      setPairingExpiresAt(result.expiresAt)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Could not create a pairing code", "Gagal membuat kode pairing"),
      )
    } finally {
      setBusy(false)
    }
  }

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

  async function checkSidecarHealth(silent = false) {
    setBusy(true)
    setSidecarHealth(null)
    try {
      let body: { status?: string; time?: string; lanAddresses?: string[] }
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        const { invoke } = await import("@tauri-apps/api/core")
        body = await invoke<typeof body>("get_sidecar_health")
      } else {
        const base = resolveLanApiBaseUrl() ?? "http://127.0.0.1:8787"
        const res = await fetch(`${base}/health`)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        body = (await res.json()) as typeof body
      }
      if (body?.status !== "ok") throw new Error(tx("Local server is not healthy", "Server lokal tidak sehat"))
      setMasterAddresses(Array.isArray(body.lanAddresses) ? body.lanAddresses : [])
      const at = body.time
        ? new Date(body.time).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Jakarta" }) + " WIB"
        : ""
      const label = tx("Local server running", "Server lokal berjalan") + (at ? ` · ${at}` : "")
      setSidecarHealth(label)
      if (!silent) toast.success(label)
    } catch (error) {
      const msg = tx(
        "Local server is not responding — restart the app on this master PC.",
        "Server lokal tidak merespons — tutup lalu buka lagi aplikasi di PC master ini.",
      ) + (error instanceof Error && error.message ? ` (${error.message})` : "")
      setSidecarHealth(msg)
      if (!silent) toast.error(msg)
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
      setPaired(true)
      toast.success(
        tx("Paired with master", "Berhasil dipasangkan ke master") +
          (loadLanDeviceId() ? ` · ${loadLanDeviceId()}` : ""),
      )
      // Unduh penuh dari master (sama seperti tombol ulang sync).
      const result = await forceFullResyncFromMaster()
      const health = await checkStoreSyncHealth()
      setStoreHealth(health)
      if (result.ok) {
        toast.success(
          tx(
            `Synced: ${result.inventoryLocal} SKUs`,
            `Tersinkron: ${result.inventoryLocal} SKU`,
          ),
        )
      } else {
        toast.error(
          result.error ??
            tx("Sync incomplete — use Re-sync", "Sync belum lengkap — gunakan Ulang sync"),
        )
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Pairing failed", "Pairing gagal"))
    } finally {
      setBusy(false)
    }
  }

  async function resyncFromMaster() {
    if (!paired) {
      toast.error(tx("Pair with master first", "Pasangkan ke master terlebih dahulu"))
      return
    }
    setResyncBusy(true)
    try {
      toast.message(
        tx("Downloading store data from master…", "Mengunduh data toko dari master…"),
      )
      const result = await forceFullResyncFromMaster()
      setStoreHealth(await checkStoreSyncHealth())
      if (result.ok) {
        toast.success(tx("Re-sync done", "Ulang sync selesai"), {
          description: result.error,
        })
      } else {
        toast.error(
          result.error ??
            tx("Re-sync failed — check LAN and master", "Ulang sync gagal — cek LAN dan master"),
        )
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Re-sync failed", "Ulang sync gagal"))
    } finally {
      setResyncBusy(false)
    }
  }

  async function publishMasterStore() {
    setPublishBusy(true)
    try {
      const { publishMasterStoreToNest } = await import("@/lib/master-publish")
      const result = await publishMasterStoreToNest()
      setStoreHealth(await checkStoreSyncHealth())
      toast.success(tx("Published to Nest", "Dipublikasikan ke Nest"), {
        description: tx(
          `${result.collectionsQueued} collections · ${result.archiveOk} archive sales`,
          `${result.collectionsQueued} koleksi · ${result.archiveOk} nota arsip`,
        ),
      })
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Publish failed", "Publikasi gagal"),
      )
    } finally {
      setPublishBusy(false)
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
              variant="outline"
              onClick={() => {
                const n = requeuePosDeadLetters()
                setOutboxDead(0)
                toast.message(tx(`${n} item(s) re-queued`, `${n} item dikirim ulang`))
              }}
            >
              {tx("Re-send dead letters", "Kirim ulang dead letter")}
            </Button>
          ) : null}
          {outboxDead > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                if (!window.confirm(tx("Delete failed items permanently?", "Hapus item gagal secara permanen? Data penjualan ini tidak akan sampai ke master."))) return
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
            <Label>{tx("Publish store data to Nest", "Publikasikan data toko ke Nest")}</Label>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="outline">
                SKU {storeHealth?.local ?? "…"}
                {storeHealth?.remote != null ? ` / Nest ${storeHealth.remote}` : ""}
              </Badge>
              <Badge variant="outline">
                GR {storeHealth?.goodsReceiptsLocal ?? "…"}
                {storeHealth?.goodsReceiptsRemote != null
                  ? ` / Nest ${storeHealth.goodsReceiptsRemote}`
                  : ""}
              </Badge>
              <Badge variant="outline">
                {tx("Sales", "Jual")} {storeHealth?.salesLocal ?? "…"}
                {storeHealth?.salesRemote != null ? ` / Nest ${storeHealth.salesRemote}` : ""}
              </Badge>
              {storeHealth?.reportStale ? (
                <Badge variant="destructive">{tx("Nest incomplete", "Nest belum lengkap")}</Badge>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              disabled={busy || publishBusy}
              onClick={() => void publishMasterStore()}
            >
              {publishBusy
                ? tx("Publishing…", "Mempublikasikan…")
                : tx("Publish catalog, GR & archive sales", "Publikasikan katalog, GR & arsip penjualan")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Required once after migration so every slave sees the same dashboard, GR list, and sales reports. Archive sales do not cut stock again.",
                "Wajib sekali setelah migrasi agar setiap slave melihat dasbor, daftar GR, dan laporan penjualan yang sama. Arsip penjualan tidak memotong stok lagi.",
              )}
            </p>
          </div>
          <div className="grid gap-2 rounded-lg border p-3">
            <Label>{tx("Master local server", "Server lokal master")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void checkSidecarHealth()}
              >
                {tx("Check connection", "Cek koneksi")}
              </Button>
              {sidecarHealth ? (
                <span className="text-xs text-muted-foreground tabular-nums">{sidecarHealth}</span>
              ) : null}
            </div>
            {masterAddresses.length ? (
              <p className="text-sm">
                {tx("Enter this IP on each cashier PC:", "Isi IP ini di setiap PC kasir:")}{" "}
                {masterAddresses.map((ip) => (
                  <code key={ip} className="bg-muted me-1 rounded px-1.5 py-0.5 font-mono">{ip}</code>
                ))}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {tx(
                "Keep this master PC on and the app open while cashiers are selling.",
                "Biarkan PC master ini menyala dan aplikasi tetap terbuka selama kasir berjualan.",
              )}
            </p>
          </div>
          <div className="grid gap-2 rounded-lg border p-3">
            <Label>{tx("Slave pairing code", "Kode pairing slave")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" disabled={busy} onClick={() => void generatePairingCode()}>
                {tx("Create one-time code", "Buat kode pairing")}
              </Button>
              {pairingCode ? (
                <>
                  <code className="bg-muted rounded-md px-3 py-2 font-mono text-sm tracking-widest">
                    {pairingCode}
                  </code>
                  <Button type="button" size="sm" variant="outline" onClick={() => void copyPairingCode()}>
                    {tx("Copy", "Salin")}
                  </Button>
                </>
              ) : null}
            </div>
            {pairingExpiresAt ? (
              <p className="text-xs text-muted-foreground">
                {tx("Valid once, until", "Berlaku sekali, sampai")}{" "}
                {new Date(pairingExpiresAt).toLocaleTimeString("id-ID", {
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: "Asia/Jakarta",
                })}{" "}
                WIB
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {tx(
                "Each code works for one cashier PC and expires after 10 minutes. Enter it on the slave under Settings → LAN Role (or the first-run wizard).",
                "Setiap kode hanya untuk satu PC kasir dan kedaluwarsa dalam 10 menit. Masukkan di slave lewat Pengaturan → Peran LAN (atau wizard awal).",
              )}
            </p>
          </div>
          <LanDevicesCard />
        </div>
      ) : (
        <div className="grid gap-3">
          {paired ? (
            <div className="grid gap-2 rounded-lg border p-3">
              <Label>{tx("Store data from master", "Data toko dari master")}</Label>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={storeHealth?.stale ? "destructive" : "outline"}>
                  SKU {storeHealth?.local ?? "…"}
                  {storeHealth?.remote != null ? ` / ${storeHealth.remote}` : ""}
                </Badge>
                <Badge
                  variant={
                    storeHealth &&
                    storeHealth.goodsReceiptsRemote != null &&
                    storeHealth.goodsReceiptsLocal < Math.floor(storeHealth.goodsReceiptsRemote * 0.9)
                      ? "destructive"
                      : "outline"
                  }
                >
                  GR {storeHealth?.goodsReceiptsLocal ?? "…"}
                  {storeHealth?.goodsReceiptsRemote != null
                    ? ` / ${storeHealth.goodsReceiptsRemote}`
                    : ""}
                </Badge>
                <Badge
                  variant={
                    storeHealth &&
                    storeHealth.salesRemote != null &&
                    storeHealth.salesLocal < Math.floor(storeHealth.salesRemote * 0.9)
                      ? "destructive"
                      : "outline"
                  }
                >
                  {tx("Sales", "Jual")} {storeHealth?.salesLocal ?? "…"}
                  {storeHealth?.salesRemote != null ? ` / ${storeHealth.salesRemote}` : ""}
                </Badge>
                {storeHealth?.reportStale ? (
                  <Badge variant="destructive">
                    {tx("Incomplete sync", "Sync belum lengkap")}
                  </Badge>
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                disabled={busy || resyncBusy}
                onClick={() => void resyncFromMaster()}
              >
                {resyncBusy
                  ? tx("Re-syncing…", "Mengunduh ulang…")
                  : tx("Re-sync all data from master", "Ulang sync semua data dari master")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {tx(
                  "Downloads catalog, GR, purchase docs, finance mirrors, and POS sales from Nest. If sales/GR stay low, ask the master PC to Publish store data first.",
                  "Mengunduh katalog, GR, dokumen pembelian, mirror keuangan, dan penjualan POS dari Nest. Jika jual/GR tetap rendah, minta PC master menekan Publikasikan data toko dulu.",
                )}
              </p>
            </div>
          ) : null}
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
            <Button type="button" disabled={busy || resyncBusy} onClick={() => void pairSlave()}>
              {busy
                ? tx("Pairing…", "Memasangkan…")
                : paired
                  ? tx("Re-pair with master", "Pair ulang ke master")
                  : tx("Pair with master", "Pasangkan ke master")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
