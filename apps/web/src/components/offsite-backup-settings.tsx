"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"

type OffsiteConfig = {
  enabled: boolean
  endpoint: string
  region: string
  bucket: string
  forcePathStyle: boolean
  outletSlug: string
  prefix: string
  retentionDays: number
  hasAccessKey: boolean
  hasSecretKey: boolean
  hasPassphrase: boolean
}

const EMPTY: OffsiteConfig = {
  enabled: false,
  endpoint: "",
  region: "",
  bucket: "",
  forcePathStyle: true,
  outletSlug: "",
  prefix: "",
  retentionDays: 30,
  hasAccessKey: false,
  hasSecretKey: false,
  hasPassphrase: false,
}

/** #113: konfigurasi backup offsite S3 (hanya desktop master). Rahasia tidak pernah dibaca balik. */
export function OffsiteBackupSettings() {
  const tx = useTx()
  const [cfg, setCfg] = useState<OffsiteConfig>(EMPTY)
  const [accessKeyId, setAccessKeyId] = useState("")
  const [secretAccessKey, setSecretAccessKey] = useState("")
  const [passphrase, setPassphrase] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core")
        setCfg(await invoke<OffsiteConfig>("get_offsite_config"))
      } catch {
        /* bukan desktop */
      }
    })()
  }, [])

  const set = <K extends keyof OffsiteConfig>(key: K, value: OffsiteConfig[K]) =>
    setCfg((prev) => ({ ...prev, [key]: value }))

  async function onSave() {
    setBusy(true)
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const saved = await invoke<OffsiteConfig>("set_offsite_config", {
        input: {
          ...cfg,
          accessKeyId: accessKeyId || null,
          secretAccessKey: secretAccessKey || null,
          passphrase: passphrase || null,
        },
      })
      setCfg(saved)
      setAccessKeyId("")
      setSecretAccessKey("")
      setPassphrase("")
      toast.success(tx("Offsite backup settings saved; service restarted.", "Pengaturan backup offsite tersimpan; layanan dijalankan ulang."))
    } catch (error) {
      toast.error(typeof error === "string" ? error : error instanceof Error ? error.message : "Gagal menyimpan")
    } finally {
      setBusy(false)
    }
  }

  const saved = (has: boolean) => (has ? tx("Saved — leave empty to keep", "Tersimpan — kosongkan untuk mempertahankan") : "")

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cfg.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        {tx("Enable scheduled offsite backup (06:00 & 18:00)", "Aktifkan backup offsite terjadwal (06:00 & 18:00)")}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label>Endpoint S3</Label><Input value={cfg.endpoint} onChange={(e) => set("endpoint", e.target.value)} placeholder="https://s3.example.com" /></div>
        <div className="space-y-1"><Label>Region</Label><Input value={cfg.region} onChange={(e) => set("region", e.target.value)} placeholder="us-east-1" /></div>
        <div className="space-y-1"><Label>Bucket</Label><Input value={cfg.bucket} onChange={(e) => set("bucket", e.target.value)} /></div>
        <div className="space-y-1"><Label>{tx("Outlet name (in file path)", "Nama toko (di path file)")}</Label><Input value={cfg.outletSlug} onChange={(e) => set("outletSlug", e.target.value)} placeholder="tokozidan" /></div>
        <div className="space-y-1"><Label>Access key ID</Label><Input autoComplete="off" value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} placeholder={saved(cfg.hasAccessKey)} /></div>
        <div className="space-y-1"><Label>Secret access key</Label><Input type="password" autoComplete="new-password" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} placeholder={saved(cfg.hasSecretKey)} /></div>
        <div className="space-y-1 sm:col-span-2">
          <Label>{tx("Encryption passphrase", "Passphrase enkripsi")}</Label>
          <Input type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder={saved(cfg.hasPassphrase)} />
          <p className="text-muted-foreground text-xs">
            {tx(
              "Without this passphrase a backup cannot be restored. Keep a copy somewhere separate from this PC.",
              "Tanpa passphrase ini backup tidak bisa dipulihkan. Simpan salinannya di tempat terpisah dari PC ini.",
            )}
          </p>
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cfg.forcePathStyle} onChange={(e) => set("forcePathStyle", e.target.checked)} />
        {tx("Path-style addressing (MinIO / RustFS / self-hosted)", "Path-style (MinIO / RustFS / self-hosted)")}
      </label>
      <Button type="button" disabled={busy} onClick={() => void onSave()}>
        {tx("Save & restart service", "Simpan & jalankan ulang layanan")}
      </Button>
    </div>
  )
}
