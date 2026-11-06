import { useEffect, useState } from "react"
import { CloudUploadIcon, Loader2Icon, ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  looksLikeNonHexPublishSecret,
  publishAndBackup,
  testGasRelayConnection,
} from "@/lib/cloud-publish"
import {
  loadCloudRelaySettings,
  saveCloudRelaySettings,
  type CloudRelayKind,
  type CloudRelaySettings,
} from "@/lib/cloud-relay-store"
import { resolveCurrentRole } from "@/lib/access-control"
import { getSession } from "@/lib/auth"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import {
  CLOUD_PUBLISH_STATUS_EVENT,
  loadCloudPublishStatus,
  noteManualCloudPublish,
  type CloudPublishStatus,
} from "@/lib/cloud-publish-scheduler"

const CLOUD_SECRET_ROLES = new Set(["superadmin", "owner", "admin"])

export function CloudPublishSettingsPanel() {
  const [settings, setSettings] = useState<CloudRelaySettings>(() => loadCloudRelaySettings())
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [autoStatus, setAutoStatus] = useState<CloudPublishStatus>(() => loadCloudPublishStatus())
  const isMaster = resolveLanDeviceRole() === "master"
  const role = resolveCurrentRole(getSession())
  const canEditSecret = CLOUD_SECRET_ROLES.has((role ?? "").toLowerCase())
  const nonHexSecretHint =
    settings.kind === "gas" && looksLikeNonHexPublishSecret(settings.publishSecret)

  useEffect(() => {
    const refresh = () => setAutoStatus(loadCloudPublishStatus())
    window.addEventListener(CLOUD_PUBLISH_STATUS_EVENT, refresh)
    return () => window.removeEventListener(CLOUD_PUBLISH_STATUS_EVENT, refresh)
  }, [])

  function update(patch: Partial<CloudRelaySettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      saveCloudRelaySettings(next)
      return loadCloudRelaySettings()
    })
  }

  async function onPublish() {
    setBusy(true)
    try {
      const result = await publishAndBackup(settings)
      if (result.publish.ok) {
        noteManualCloudPublish(true)
        toast.success(
          result.backup.ok
            ? `Publikasi & backup berhasil (${new Date(result.publish.publishedAt).toLocaleString("id-ID")})`
            : `Publikasi berhasil; backup: ${result.backup.message}`,
        )
      } else {
        noteManualCloudPublish(false, result.publish.message)
        toast.error(result.publish.message)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Publish gagal")
    } finally {
      setBusy(false)
    }
  }

  async function onTestConnection() {
    setTesting(true)
    try {
      const result = await testGasRelayConnection(settings)
      if (result.ok) {
        toast.success("Koneksi GAS & PUBLISH_SECRET OK")
      } else {
        toast.error(result.message)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Uji koneksi gagal")
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CloudUploadIcon className="size-4" /> Relay Cloud (GAS / Nest)
          </CardTitle>
          <CardDescription>
            Master mem-publish katalog + ringkasan omzet ke cloud. GAS = folder Drive
            &quot;LUNAKERAS Backups&quot; (satu lokasi dengan Apps Script) + dashboard owner
            (?action=dashboard) + website Vercel. Bukan database operasional (SQLite master
            tetap sumber kebenaran). Setup: buat Apps Script dulu → jalankan setupInitial.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!isMaster ? (
            <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
              Perangkat ini slave. Publish cloud hanya dari PC master (IP master kosong di
              Pengaturan → Peran LAN).
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Jenis Relay</Label>
              <Select
                value={settings.kind}
                onValueChange={(value) => update({ kind: value as CloudRelayKind })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="gas">Google Apps Script (produksi)</SelectItem>
                  <SelectItem value="nest">Nest /public (uji lokal)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cloud-url">
                {settings.kind === "gas" ? "URL Web App GAS" : "Basis URL Nest API"}
              </Label>
              <Input
                id="cloud-url"
                placeholder={
                  settings.kind === "gas"
                    ? "https://script.google.com/macros/s/…/exec"
                    : "http://127.0.0.1:8787"
                }
                value={settings.baseUrl}
                onChange={(event) => update({ baseUrl: event.target.value })}
                onBlur={() => {
                  if (settings.kind === "gas" && settings.baseUrl) {
                    update({ baseUrl: settings.baseUrl })
                  }
                }}
              />
              {settings.kind === "gas" ? (
                <p className="text-muted-foreground text-xs">
                  Tempel URL deployment yang berakhiran <code>/exec</code> (bukan
                  query dashboard). Di dialog deploy GAS: jalankan sebagai akun Anda ·
                  siapa yang bisa akses = <strong>Anyone</strong> (anonim — bukan akun
                  Google). Setelah ubah kode/izin: buat versi baru / deployment baru
                  lalu salin URL baru. Uji di browser path{" "}
                  <code>{"…/exec?action=" + "owner-summary"}</code> harus membalas
                  JSON.
                </p>
              ) : null}
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cloud-publish-secret">PUBLISH_SECRET</Label>
              <div className="flex gap-2">
                <Input
                  id="cloud-publish-secret"
                  name="lunakeras-publish-secret"
                  // Hindari autofill password browser (sering menempelkan sandi Google /
                  // Spreadsheet ID → bad-signature padahal secret GAS sudah benar).
                  type={showSecret ? "text" : "password"}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-form-type="other"
                  placeholder="Samakan persis dengan Script Properties → PUBLISH_SECRET"
                  value={settings.publishSecret}
                  disabled={!canEditSecret}
                  onChange={(event) => update({ publishSecret: event.target.value })}
                  onFocus={(event) => {
                    // Blokir autofill agresif: baca ulang dari storage saat fokus.
                    if (!canEditSecret) return
                    event.currentTarget.removeAttribute("readonly")
                  }}
                  readOnly={canEditSecret}
                  onClick={(event) => {
                    if (canEditSecret) event.currentTarget.removeAttribute("readonly")
                  }}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  disabled={!settings.publishSecret}
                  onClick={() => setShowSecret((v) => !v)}
                >
                  {showSecret ? "Sembunyi" : "Lihat"}
                </Button>
              </div>
              {!canEditSecret ? (
                <p className="text-muted-foreground text-xs">
                  Hanya owner/admin yang boleh mengubah PUBLISH_SECRET (tersimpan di PC master
                  terpercaya — jangan bagikan ke kasir).
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Disimpan di localStorage PC master. Harus sama persis dengan properti{" "}
                  <code>PUBLISH_SECRET</code> di GAS (bukan <code>SPREADSHEET_ID</code> /{" "}
                  <code>BACKUP_FOLDER_ID</code>).
                </p>
              )}
              {nonHexSecretHint ? (
                <p className="text-muted-foreground text-xs">
                  Format non-hex (boleh). Pastikan tidak tertukar dengan ID Spreadsheet/folder di
                  baris Script Properties yang lain.
                </p>
              ) : null}
            </div>
          </div>

          <p className="text-muted-foreground text-xs">
            GAS: buat project Apps Script → jalankan <code>setupInitial</code> (otomatis
            Spreadsheet + folder <code>LUNAKERAS Backups</code> di Drive) → Deploy Web App.
            Setelah update <code>Code.gs</code>: New deployment lalu salin URL /exec baru.
            Vercel: <code>PUBLIC_GAS_URL</code> = URL Web App +{" "}
            <code>PUBLIC_PUBLISH_SECRET</code> (DEPLOYMENT.md).
          </p>

          {isMaster ? (
            <p className="text-muted-foreground text-xs">
              Katalog otomatis tiap 30 menit bila ada perubahan. Rincian owner
              dikirim bertahap: hanya baris yang belum ada atau berubah di cloud,
              lalu sekali lagi setelah shift kasir utuh.
              {autoStatus.lastOkAt
                ? ` Terakhir ${new Date(autoStatus.lastOkAt).toLocaleString("id-ID")}${autoStatus.lastMode === "manual" ? " (manual)" : ""}.`
                : " Belum ada unggahan otomatis pada PC ini."}
              {autoStatus.lastError ? ` Gagal terakhir: ${autoStatus.lastError}` : ""}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {settings.kind === "gas" ? (
              <Button
                type="button"
                variant="outline"
                disabled={testing || busy || !isMaster}
                onClick={() => void onTestConnection()}
              >
                {testing ? <Loader2Icon className="animate-spin" /> : <ShieldCheckIcon />}
                Uji koneksi &amp; secret
              </Button>
            ) : null}
            <Button type="button" disabled={busy || testing || !isMaster} onClick={() => void onPublish()}>
              {busy ? <Loader2Icon className="animate-spin" /> : <CloudUploadIcon />}
              Publikasi &amp; Backup (snapshot GAS)
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
