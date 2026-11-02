import { useState } from "react"
import { CloudUploadIcon, Loader2Icon } from "lucide-react"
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
import { publishAndBackup } from "@/lib/cloud-publish"
import {
  loadCloudRelaySettings,
  saveCloudRelaySettings,
  type CloudRelayKind,
  type CloudRelaySettings,
} from "@/lib/cloud-relay-store"
import { resolveCurrentRole } from "@/lib/access-control"
import { getSession } from "@/lib/auth"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"

const CLOUD_SECRET_ROLES = new Set(["superadmin", "owner", "admin"])

export function CloudPublishSettingsPanel() {
  const [settings, setSettings] = useState<CloudRelaySettings>(() => loadCloudRelaySettings())
  const [busy, setBusy] = useState(false)
  const isMaster = resolveLanDeviceRole() === "master"
  const role = resolveCurrentRole(getSession())
  const canEditSecret = CLOUD_SECRET_ROLES.has((role ?? "").toLowerCase())

  function update(patch: Partial<CloudRelaySettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      saveCloudRelaySettings(next)
      return next
    })
  }

  async function onPublish() {
    setBusy(true)
    try {
      const result = await publishAndBackup(settings)
      if (result.publish.ok) {
        toast.success(
          result.backup.ok
            ? `Publikasi & backup berhasil (${new Date(result.publish.publishedAt).toLocaleString("id-ID")})`
            : `Publikasi berhasil; backup: ${result.backup.message}`,
        )
      } else {
        toast.error(result.publish.message)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Publish gagal")
    } finally {
      setBusy(false)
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
              <Label htmlFor="cloud-secret">PUBLISH_SECRET</Label>
              <Input
                id="cloud-secret"
                type="password"
                autoComplete="off"
                placeholder="Rahasia yang sama dengan Script Properties / Nest PUBLISH_SECRET"
                value={settings.publishSecret}
                disabled={!canEditSecret}
                onChange={(event) => update({ publishSecret: event.target.value })}
              />
              {!canEditSecret ? (
                <p className="text-muted-foreground text-xs">
                  Hanya owner/admin yang boleh mengubah PUBLISH_SECRET (tersimpan di PC master
                  terpercaya — jangan bagikan ke kasir).
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Disimpan di localStorage PC master. Amankan fisik perangkat; batasi role yang
                  mengakses tab ini.
                </p>
              )}
            </div>
          </div>

          <p className="text-muted-foreground text-xs">
            GAS: buat project Apps Script → jalankan <code>setupInitial</code> (otomatis
            Spreadsheet + folder <code>LUNAKERAS Backups</code> di Drive) → Deploy Web App.
            Vercel: <code>PUBLIC_SITE_URL</code> = URL?action=site,{" "}
            <code>PUBLIC_OWNER_URL</code> = URL?action=owner-summary (DEPLOYMENT.md).
          </p>

          <Button type="button" disabled={busy || !isMaster} onClick={() => void onPublish()}>
            {busy ? <Loader2Icon className="animate-spin" /> : <CloudUploadIcon />}
            Publikasi &amp; Backup (snapshot GAS)
          </Button>
        </CardContent>
      </Card>

    </div>
  )
}
