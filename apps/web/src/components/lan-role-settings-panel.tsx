"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"
import { LanDevicesCard } from "@/components/lan-devices-card"
import { ReplicaFailoverPanel } from "@/components/replica-failover-panel"
import { LanBrowserUrlCard } from "@/components/lan-browser-url-card"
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
  POS_OUTBOX_EVENT,
  posOutboxDeadCount,
  posOutboxLatestRejection,
  posOutboxPendingCount,
  requeuePosDeadLetters,
} from "@/lib/pos-master-sync"
import { isDeadLetterBacklogHigh } from "@/lib/pos-outbox-failure"
import { OutboxFailureNotice } from "@/components/outbox-failure-notice"
import { FailoverResendControl } from "@/components/failover-resend-control"
import {
  checkCatalogSyncHealth,
  checkStoreSyncHealth,
  type CatalogSyncHealth,
  type StoreSyncHealth,
} from "@/lib/live-refresh"
import { runUnifiedStoreSync } from "@/lib/store-sync-now"
import { isDesktopRuntime } from "@/lib/save-blob"
import { ValueSkeleton } from "@/components/loading-skeletons"
import {
  loadDesktopPrefs,
  saveDesktopPrefs,
  type DesktopPrefs,
} from "@/lib/desktop-prefs"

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
  const [syncBusy, setSyncBusy] = useState(false)
  const [sidecarHealth, setSidecarHealth] = useState<string | null>(null)
  const [masterAddresses, setMasterAddresses] = useState<string[]>([])
  const [outboxPending, setOutboxPending] = useState(() => posOutboxPendingCount())
  const [outboxDead, setOutboxDead] = useState(() => posOutboxDeadCount())
  const [outboxRejection, setOutboxRejection] = useState(() => posOutboxLatestRejection())
  // Klien jarak jauh hanya menyimpan data item (SKU); PC master juga memeriksa GR & penjualan lokalnya.
  const [storeHealth, setStoreHealth] = useState<(CatalogSyncHealth & Partial<StoreSyncHealth>) | null>(null)
  const [storeHealthLoading, setStoreHealthLoading] = useState(false)
  const [desktopPrefs, setDesktopPrefs] = useState<DesktopPrefs>({
    autorun: true,
    closeToTray: true,
  })
  const [desktopPrefsBusy, setDesktopPrefsBusy] = useState(false)
  const desktop = isDesktopRuntime()

  useEffect(() => {
    const refresh = () => {
      setHost(loadLanMasterHost())
      setRole(resolveLanDeviceRole())
      setApiPreview(resolveLanApiBaseUrl())
      setPaired(Boolean(loadLanDeviceToken()))
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
      setOutboxRejection(posOutboxLatestRejection())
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
    if (!desktop) return
    void loadDesktopPrefs().then(setDesktopPrefs)
  }, [desktop])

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

  async function patchDesktopPrefs(patch: Partial<DesktopPrefs>) {
    if (!desktop || desktopPrefsBusy) return
    setDesktopPrefsBusy(true)
    try {
      const next = await saveDesktopPrefs(patch)
      setDesktopPrefs(next)
      toast.success(
        tx("Desktop preference saved", "Preferensi desktop disimpan"),
      )
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Could not save preference", "Gagal menyimpan preferensi"),
      )
    } finally {
      setDesktopPrefsBusy(false)
    }
  }

  useEffect(() => {
    if (!paired && role === "slave") {
      setStoreHealth(null)
      return
    }
    if (role !== "slave" && role !== "master") return
    let cancelled = false
    const refresh = () => {
      setStoreHealthLoading(true)
      void (role === "slave" ? checkCatalogSyncHealth() : checkStoreSyncHealth())
        .catch(() => null)
        .then((health) => {
          if (cancelled) return
          setStoreHealth(health)
          setStoreHealthLoading(false)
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
      // Sync penuh lewat jalur tunggal (sama tombol Sync sekarang / auto-sync).
      const result = await runUnifiedStoreSync({ quiet: false })
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
      setOutboxRejection(posOutboxLatestRejection())
      setStoreHealth(await (role === "slave" ? checkCatalogSyncHealth() : checkStoreSyncHealth()))
      if (result.ok) {
        toast.success(tx("Sync done", "Sync selesai"), {
          description: result.detail,
        })
      } else {
        toast.error(
          result.error ??
            tx(
              "Sync incomplete — press Sync now or wait for auto-sync",
              "Sync belum lengkap — tekan Sync sekarang atau tunggu auto-sync",
            ),
        )
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Pairing failed", "Pairing gagal"))
    } finally {
      setBusy(false)
    }
  }

  async function resendRejected() {
    if (syncBusy) return
    setSyncBusy(true)
    try {
      const count = await requeuePosDeadLetters({ flush: true })
      toast.success(tx("Rejected items resent", "Item yang ditolak dikirim ulang"), {
        description: tx(
          `${count} item queued again. Items the master still rejects return to this list.`,
          `${count} item masuk antrean lagi. Item yang masih ditolak master kembali ke daftar ini.`,
        ),
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Resend failed", "Kirim ulang gagal"))
    } finally {
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
      setOutboxRejection(posOutboxLatestRejection())
      setSyncBusy(false)
    }
  }

  async function syncNow() {
    if (role === "slave" && !paired) {
      toast.error(tx("Pair with master first", "Pasangkan ke master terlebih dahulu"))
      return
    }
    if (syncBusy) return
    setSyncBusy(true)
    try {
      const result = await runUnifiedStoreSync({ quiet: false })
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
      setOutboxRejection(posOutboxLatestRejection())
      setStoreHealth(await (role === "slave" ? checkCatalogSyncHealth() : checkStoreSyncHealth()))
      if (result.ok) {
        toast.success(tx("Sync done", "Sync selesai"), {
          description: result.detail,
        })
      } else {
        toast.error(
          result.error ??
            tx("Sync failed — check LAN", "Sync gagal — cek jaringan LAN"),
        )
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : tx("Sync failed", "Sync gagal"),
      )
    } finally {
      setSyncBusy(false)
    }
  }

  // Count not known yet: skeleton while checking, a dash when there is nothing to check.
  const healthPlaceholder = storeHealthLoading ? <ValueSkeleton className="h-3 w-6" /> : "—"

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

      {desktop ? (
        <div className="space-y-3 rounded-lg border p-4">
          <div className="space-y-1">
            <h4 className="text-sm font-semibold">
              {tx("Desktop background", "Latar belakang desktop")}
            </h4>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Master LAN API uses the device token — no ERP UI login required. Keep the app running (tray is enough) so cashiers can sync.",
                "API LAN master memakai token perangkat — tidak perlu login UI ERP. Biarkan aplikasi berjalan (cukup di tray) agar kasir bisa sync.",
              )}
            </p>
          </div>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={desktopPrefs.autorun}
              disabled={desktopPrefsBusy}
              onChange={(e) => void patchDesktopPrefs({ autorun: e.target.checked })}
            />
            <span className="grid gap-0.5 text-sm">
              <span className="font-medium">
                {tx("Start when PC starts (autorun)", "Jalankan saat PC menyala (autorun)")}
              </span>
              <span className="text-xs text-muted-foreground">
                {tx(
                  "Registers with Windows/macOS login. Starts minimized to tray (--background).",
                  "Mendaftar ke login Windows/macOS. Mulai diminimalkan ke tray (--background).",
                )}
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-4"
              checked={desktopPrefs.closeToTray}
              disabled={desktopPrefsBusy}
              onChange={(e) =>
                void patchDesktopPrefs({ closeToTray: e.target.checked })
              }
            />
            <span className="grid gap-0.5 text-sm">
              <span className="font-medium">
                {tx("Close window to tray", "Tutup jendela ke tray")}
              </span>
              <span className="text-xs text-muted-foreground">
                {tx(
                  "Keeps Nest/SQLite running for slave sync. Quit from the tray menu to stop the service.",
                  "Menjaga Nest/SQLite tetap jalan untuk sync slave. Hentikan layanan lewat menu tray → Keluar.",
                )}
              </span>
            </span>
          </label>
        </div>
      ) : null}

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

      <div className="grid gap-3 rounded-lg border p-3">
        <div className="space-y-1">
          <Label>{tx("Data sync", "Sinkronisasi data")}</Label>
          <p className="text-xs text-muted-foreground">
            {role === "slave"
              ? tx(
                  "One button: send local sales to master and download store data. Auto-sync also runs in the background.",
                  "Satu tombol: kirim penjualan lokal ke master dan unduh data toko. Auto-sync juga berjalan di latar belakang.",
                )
              : tx(
                  "One button: send pending POS queue, publish store data, and make every connected cashier PC sync too (offline PCs follow when they reconnect). Auto-sync also runs in the background.",
                  "Satu tombol: kirim antrean POS, publikasikan data toko, dan minta semua PC kasir yang terhubung ikut sinkron (PC yang offline menyusul saat tersambung lagi). Auto-sync juga berjalan di latar belakang.",
                )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={outboxPending > 0 ? "secondary" : "outline"}>
            {tx("Queue", "Antrean")}: {outboxPending}
          </Badge>
          {outboxDead > 0 ? (
            <Badge variant="destructive">
              {tx("Needs retry", "Perlu diulang")}: {outboxDead}
            </Badge>
          ) : null}
          <Badge variant="outline">
            SKU {storeHealth?.local ?? healthPlaceholder}
            {storeHealth?.remote != null ? ` / ${storeHealth.remote}` : ""}
          </Badge>
          {role === "master" ? (
            <>
              <Badge variant="outline">
                GR {storeHealth?.goodsReceiptsLocal ?? healthPlaceholder}
                {storeHealth?.goodsReceiptsRemote != null
                  ? ` / ${storeHealth.goodsReceiptsRemote}`
                  : ""}
              </Badge>
              <Badge variant="outline">
                {tx("Sales", "Jual")} {storeHealth?.salesLocal ?? healthPlaceholder}
                {storeHealth?.salesRemote != null ? ` / ${storeHealth.salesRemote}` : ""}
              </Badge>
            </>
          ) : null}
          {(storeHealth?.reportStale ?? storeHealth?.stale) ? (
            <Badge variant="destructive">
              {tx("Incomplete", "Belum lengkap")}
            </Badge>
          ) : (
            <Badge variant="outline">{tx("Auto-sync on", "Auto-sync aktif")}</Badge>
          )}
        </div>
        <Button
          type="button"
          disabled={busy || syncBusy || (role === "slave" && !paired)}
          onClick={() => void syncNow()}
          data-testid="lan-sync-now"
        >
          {syncBusy
            ? tx("Syncing…", "Menyinkronkan…")
            : role === "slave"
              ? tx("Update item data & send queue", "Perbarui data item & kirim antrean")
              : tx("Sync now", "Sync sekarang")}
        </Button>
        {isDeadLetterBacklogHigh(outboxDead) ? (
          <p className="text-sm text-destructive" data-testid="lan-outbox-dead-backlog">
            {tx(
              `${outboxDead} failed POS item(s) are waiting on this PC. None are discarded, but they have not reached the master yet: resolve the cause and press Sync now before shutting this PC down.`,
              `${outboxDead} item POS gagal menunggu di PC ini. Tidak ada yang dibuang, tetapi belum sampai ke master: atasi penyebabnya lalu tekan Sync sekarang sebelum PC ini dimatikan.`,
            )}
          </p>
        ) : null}
        {outboxRejection ? (
          <div className="grid gap-2">
            <p className="text-sm text-destructive" data-testid="lan-outbox-rejection">
              {tx(
                `${outboxRejection.count} item rejected by the master are not retried automatically. Latest: ${outboxRejection.error}. Fix the cause, then press Sync now or Resend rejected.`,
                `${outboxRejection.count} item ditolak master dan tidak dikirim ulang otomatis. Terakhir: ${outboxRejection.error}. Perbaiki penyebabnya, lalu tekan Sync sekarang atau Kirim ulang yang ditolak.`,
              )}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-fit"
              disabled={syncBusy}
              onClick={() => void resendRejected()}
              data-testid="lan-outbox-resend-rejected"
            >
              {tx("Resend rejected", "Kirim ulang yang ditolak")}
            </Button>
          </div>
        ) : null}
        <OutboxFailureNotice />
        {role === "slave" ? <FailoverResendControl /> : null}
      </div>

      {role === "master" ? (
        <div className="grid gap-3">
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
          <LanBrowserUrlCard addresses={masterAddresses} />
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
            <Button type="button" disabled={busy || syncBusy} onClick={() => void pairSlave()}>
              {busy
                ? tx("Pairing…", "Memasangkan…")
                : paired
                  ? tx("Re-pair with master", "Pair ulang ke master")
                  : tx("Pair with master", "Pasangkan ke master")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {tx(
                "After pairing, use the sync button above (or wait for auto-sync) to download item data. Transactions and reports are read live from the master.",
                "Setelah pairing, gunakan tombol sync di atas (atau tunggu auto-sync) untuk mengunduh data item. Transaksi dan laporan dibaca langsung dari master.",
              )}
            </p>
          </div>
          <ReplicaFailoverPanel />
          <div
            className={
              "rounded-lg border p-3 text-sm " +
              (outboxPending + outboxDead === 0
                ? "border-emerald-500/30 bg-emerald-500/5"
                : "border-amber-500/40 bg-amber-500/10")
            }
            data-testid="lan-cutover-readiness"
          >
            <Label>
              {tx("Browser cutover readiness", "Kesiapan cutover browser")}
            </Label>
            <p className="mt-1 text-xs text-muted-foreground">
              {outboxPending + outboxDead === 0
                ? tx(
                    "Outbox empty — this cashier PC is safe to retire before moving work to browser clients.",
                    "Antrean kosong — PC kasir ini aman dinonaktifkan sebelum pindah ke klien browser.",
                  )
                : tx(
                    `Do not shut down this slave yet: ${outboxPending} pending + ${outboxDead} failed sale(s) still need Sync now.`,
                    `Jangan matikan slave ini dulu: ${outboxPending} antrean + ${outboxDead} gagal masih perlu Sync sekarang.`,
                  )}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
