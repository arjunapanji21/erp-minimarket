"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import {
  HardDriveIcon,
  Loader2Icon,
  RotateCcwIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { formatRestoreFailure } from "@/lib/db-epoch"
import { reloadAppAfterFactoryReset } from "@/lib/factory-reset-client"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { OffsiteBackupSettings } from "@/components/offsite-backup-settings"
import { CloudReplicaSettings } from "@/components/cloud-replica-settings"
import { LegacyImportPanel } from "@/components/legacy-import-panel"
import {
  OwnerCredentialsDialog,
  type OwnerCredentials,
} from "@/components/owner-credentials-dialog"
import { SystemCheckSettings } from "@/components/system-check-settings"
import { buildSqliteBackupFileName } from "@/lib/cloud-publish"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import { SystemApi } from "@/lib/system-check"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

function PanelCard({
  step,
  title,
  description,
  tone = "default",
  children,
}: {
  step?: string
  title: string
  description: string
  tone?: "default" | "danger"
  children: ReactNode
}) {
  return (
    <section
      className={cn(
        "space-y-4 rounded-xl border p-4 sm:p-5",
        tone === "danger" && "border-destructive/40 bg-destructive/5",
      )}
    >
      <div className="space-y-1">
        <h4 className="flex flex-wrap items-center gap-2 text-base font-medium tracking-tight">
          {step ? (
            <span
              className={cn(
                "inline-flex size-6 items-center justify-center rounded-full text-[11px] font-semibold",
                tone === "danger"
                  ? "bg-destructive text-destructive-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {step}
            </span>
          ) : null}
          {title}
        </h4>
        <p className="text-muted-foreground text-sm leading-relaxed">{description}</p>
      </div>
      {children}
    </section>
  )
}

/** Tab Backup & Pemulihan: salinan SQLite + restore + migrasi pack + Cek & Perbaiki + factory reset. */
export function DbBackupPanel() {
  const tx = useTx()
  const isMaster = resolveLanDeviceRole() === "master"
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<string[]>([])
  const [backupsDir, setBackupsDir] = useState("")
  const [selectedBackup, setSelectedBackup] = useState("")
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetPhrase, setResetPhrase] = useState("")
  const [resetBusy, setResetBusy] = useState(false)
  // #114: daftar backup di S3 (setelah login pemilik) + sesi API yang dipakai untuk unduh.
  const [s3Open, setS3Open] = useState(false)
  const [s3List, setS3List] = useState<Array<{ key: string; name: string; bytes: number; at: string }>>([])
  const s3Api = useRef<SystemApi | null>(null)

  const refresh = useCallback(async () => {
    if (!isMaster) return
    try {
      if (isTauri()) {
        const { invoke } = await import("@tauri-apps/api/core")
        const [list, dir] = await Promise.all([
          invoke<string[]>("list_master_backups"),
          invoke<string>("get_backups_dir").catch(() => ""),
        ])
        setFiles(list)
        setBackupsDir(dir)
        setSelectedBackup((prev) => prev || list[0] || "")
      }
    } catch {
      setFiles([])
      setBackupsDir("")
    }
  }, [isMaster])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function ensureApiAuthed(credentials: OwnerCredentials): Promise<SystemApi> {
    const api = SystemApi.forThisDevice()
    if (!api) throw new Error("API master tidak tersedia")
    if (!credentials.pin.trim()) throw new Error("PIN pemilik wajib diisi")
    if (!api.token) await api.auth(credentials.username, credentials.pin)
    return api
  }

  async function onBackup() {
    if (!isTauri()) {
      toast.error(
        tx(
          "SQLite backup is only available in the desktop app",
          "Backup SQLite hanya tersedia di aplikasi desktop",
        ),
      )
      return
    }
    setBusy(true)
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const path = await invoke<string>("backup_master_db", {
        fileName: buildSqliteBackupFileName(),
      })
      toast.success(tx("Backup saved", "Backup disimpan") + `: ${path}`)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function onListS3(credentials: OwnerCredentials) {
    setBusy(true)
    try {
      const api = await ensureApiAuthed(credentials)
      s3Api.current = api
      setS3List(await api.request<typeof s3List>("GET", "/offsite/backups"))
      setS3Open(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function onFetchS3(key: string) {
    setBusy(true)
    try {
      const api = s3Api.current
      if (!api) throw new Error("Sesi berakhir — muat ulang daftar")
      const out = await api.request<{ name: string }>("POST", "/offsite/fetch", { key })
      await refresh()
      setSelectedBackup(out.name)
      toast.success(
        tx(
          `Downloaded and verified as ${out.name}. Press Restore and enter the owner PIN.`,
          `Diunduh dan terverifikasi sebagai ${out.name}. Tekan Pulihkan lalu isi PIN pemilik.`,
        ),
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  function requestRestore() {
    const name = selectedBackup.trim()
    if (!name) {
      toast.error(tx("Select a backup first", "Pilih file backup dulu"))
      return
    }
    setRestoreOpen(true)
  }

  async function onRestore(credentials: OwnerCredentials) {
    const name = selectedBackup.trim()
    if (!name) {
      toast.error(tx("Select a backup first", "Pilih file backup dulu"))
      return
    }
    setBusy(true)
    try {
      // P1 #14: hanya jalur Nest ber-PIN — tidak ada restore file-copy dari WebView.
      const api = SystemApi.forThisDevice()
      if (!api) throw new Error("API master tidak tersedia — pastikan sidecar berjalan")
      const authed = await ensureApiAuthed(credentials)
      const out = await authed.restore(name, credentials.pin)
      if (out.ok !== true) {
        toast.error(formatRestoreFailure(out))
        return
      }
      const rows = out.manifest?.restored?.entities
      toast.success(
        tx(
          `Restored from ${out.restoredFrom}. Previous copy: ${out.preRestore}${rows != null ? ` · ${rows} rows match the backup` : ""}`,
          `Dipulihkan dari ${out.restoredFrom}. Cadangan sebelumnya: ${out.preRestore}${rows != null ? ` · ${rows} baris cocok dengan backup` : ""}`,
        ),
      )
      setRestoreOpen(false)
      const { reloadAppAfterRestore } = await import("@/lib/db-epoch-client")
      await reloadAppAfterRestore()
      return
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function onImportDbFromDialog() {
    if (!isTauri()) {
      toast.error(
        tx(
          "Importing a .db file requires the desktop app",
          "Impor file .db membutuhkan aplikasi desktop",
        ),
      )
      return
    }
    setBusy(true)
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const staged = await invoke<string>("stage_imported_backup_via_dialog")
      setSelectedBackup(staged)
      toast.success(
        tx(
          `File staged as ${staged}. Press Restore and enter the owner PIN.`,
          `File disiapkan sebagai ${staged}. Tekan Pulihkan lalu isi PIN pemilik.`,
        ),
      )
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function onFactoryReset(credentials: OwnerCredentials) {
    const phrase = resetPhrase.trim().toUpperCase().replace(/\s+/g, "")
    if (phrase !== "KOSONGKAN") {
      toast.error(
        tx('Type KOSONGKAN to confirm', 'Ketik KOSONGKAN untuk mengonfirmasi'),
      )
      return
    }
    setResetBusy(true)
    try {
      const api = SystemApi.forThisDevice()
      if (!api) throw new Error("API master tidak tersedia — factory reset hanya di PC master")
      await api.auth(credentials.username, credentials.pin)
      const out = await api.factoryReset(credentials.username, credentials.pin, "KOSONGKAN")
      if (!out.ok) throw new Error(out.message || "Pengosongan gagal")
      toast.success(
        tx(
          `Data cleared. Safety backup: ${out.preReset}. Opening setup…`,
          `Data dikosongkan. Cadangan aman: ${out.preReset}. Membuka setup…`,
        ),
      )
      setResetOpen(false)
      setResetPhrase("")
      await reloadAppAfterFactoryReset()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setResetBusy(false)
    }
  }

  const selectable = files.filter((n) => !n.startsWith("pre_restore_"))
  const restoreName = selectedBackup.trim()

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1">
        <h3 className="text-lg font-medium tracking-tight">
          {tx("Backup & recovery", "Backup & pemulihan")}
        </h3>
        <p className="text-muted-foreground text-sm leading-relaxed">
          {tx(
            "Back up, restore, import from a previous app, repair this PC, or wipe the store back to a fresh install.",
            "Cadangkan, pulihkan, impor dari aplikasi lama, perbaiki PC ini, atau kosongkan toko seperti instalasi baru.",
          )}
        </p>
      </div>

      {isMaster ? (
        <>
          <PanelCard
            step="1"
            title={tx("Backup now", "Cadangkan sekarang")}
            description={tx(
              "Copies kit-master.db next to the app install folder (same drive). Survives a C: wipe if the app is installed elsewhere.",
              "Menyalin kit-master.db ke folder instalasi (drive yang sama). Tetap aman bila C: rusak selama app di drive lain.",
            )}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Button type="button" disabled={busy || !isTauri()} onClick={() => void onBackup()}>
                {busy ? <Loader2Icon className="size-4 animate-spin" /> : <HardDriveIcon className="size-4" />}
                {tx("Backup now", "Backup sekarang")}
              </Button>
              <p className="text-muted-foreground text-sm">
                <span className="font-medium tabular-nums text-foreground">{selectable.length}</span>{" "}
                {tx(
                  "backup files (daily ×7, weekly ×4, pre-repair ×10, pre-import kept forever).",
                  "file backup (harian ×7, mingguan ×4, sebelum perbaikan ×10, sebelum impor disimpan permanen).",
                )}
              </p>
            </div>
            {backupsDir ? (
              <p className="text-muted-foreground break-all font-mono text-[11px]" title={backupsDir}>
                {tx("Location", "Lokasi")}: {backupsDir}
              </p>
            ) : null}
          </PanelCard>

          <PanelCard
            step="2"
            title={tx("Restore", "Pulihkan")}
            description={tx(
              "Pick a verified backup on this PC, or stage a .db from USB / another master. Owner PIN is asked when you restore.",
              "Pilih backup terverifikasi di PC ini, atau siapkan .db dari USB / master lain. PIN pemilik diminta saat memulihkan.",
            )}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="bk-select">{tx("Backup file", "File backup")}</Label>
              <select
                id="bk-select"
                className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                value={selectedBackup}
                onChange={(e) => setSelectedBackup(e.target.value)}
                disabled={busy || selectable.length === 0}
                data-testid="backup-restore-select"
              >
                {selectable.length === 0 ? (
                  <option value="">{tx("No backups yet", "Belum ada backup")}</option>
                ) : (
                  selectable.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || !isTauri()}
                onClick={() => void onImportDbFromDialog()}
              >
                <HardDriveIcon className="size-4" />
                {tx("Import .db from USB / other PC…", "Impor .db dari USB / PC lain…")}
              </Button>
              <p className="text-muted-foreground text-xs">
                {tx(
                  "Opens a system file dialog (path is never taken from the page).",
                  "Membuka dialog file sistem (path tidak diambil dari halaman).",
                )}
              </p>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                variant="destructive"
                disabled={busy || !selectedBackup}
                onClick={requestRestore}
              >
                {busy ? <Loader2Icon className="size-4 animate-spin" /> : <RotateCcwIcon className="size-4" />}
                {tx("Restore selected", "Pulihkan yang dipilih")}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void refresh()}>
                {tx("Refresh list", "Muat ulang daftar")}
              </Button>
            </div>
          </PanelCard>

          <PanelCard
            step="3"
            title={tx("Import from a previous app", "Impor dari aplikasi lama")}
            description={tx(
              "Software Minimarket (.sql), iPOS5, or a LUNAKERAS pack. Catalog goes to the master; old sales stay in the read-only archive. Owner PIN is asked when you apply.",
              "Software Minimarket (.sql), iPOS5, atau pack LUNAKERAS. Katalog masuk master; penjualan lama tetap di arsip baca-saja. PIN pemilik diminta saat menerapkan.",
            )}
          >
            <LegacyImportPanel busy={busy} setBusy={setBusy} />
          </PanelCard>

          {isTauri() ? (
            <PanelCard
              title={tx("Offsite backup (S3)", "Backup offsite (S3)")}
              description={tx(
                "Encrypted full database backup to your S3 bucket, twice a day. Secrets are stored encrypted on this PC and never shown again.",
                "Backup database penuh terenkripsi ke bucket S3 dua kali sehari. Rahasia disimpan terenkripsi di PC ini dan tidak ditampilkan lagi.",
              )}
            >
              <OffsiteBackupSettings />
              <div className="space-y-2 border-t pt-3">
                <p className="text-sm font-medium">{tx("Restore from S3", "Pulihkan dari S3")}</p>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setS3Open(true)}>
                  {tx("Show backups in S3", "Tampilkan backup di S3")}
                </Button>
                {s3List.length ? (
                  <ul className="divide-y rounded-md border text-sm">
                    {s3List.map((b) => (
                      <li key={b.key} className="flex items-center justify-between gap-2 p-2">
                        <span>
                          {new Date(b.at).toLocaleString("id-ID")} · {(b.bytes / 1048576).toFixed(1)} MB
                        </span>
                        <Button type="button" size="sm" disabled={busy} onClick={() => void onFetchS3(b.key)}>
                          {tx("Download & prepare", "Unduh & siapkan")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </PanelCard>
          ) : null}

          {isTauri() ? (
            <PanelCard
              title={tx("Cloud replica", "Replika cloud")}
              description={tx(
                "Sends store changes to the cloud copy in the background. Off by default. The token is stored encrypted on this PC and never shown again.",
                "Mengirim perubahan data toko ke salinan cloud di latar belakang. Mati secara bawaan. Token disimpan terenkripsi di PC ini dan tidak ditampilkan lagi.",
              )}
            >
              <CloudReplicaSettings />
            </PanelCard>
          ) : null}
        </>
      ) : (
        <p className="text-muted-foreground rounded-xl border p-4 text-sm">
          {tx(
            "SQLite backup runs on the master PC only. This device is a LAN slave.",
            "Backup SQLite hanya di PC master. Perangkat ini adalah slave LAN.",
          )}
        </p>
      )}

      <PanelCard
        step="4"
        title={tx("System check & repair", "Cek & perbaiki sistem")}
        description={tx(
          "Health checks, automatic repair, and support package for this PC.",
          "Pemeriksaan kesehatan, perbaikan otomatis, dan paket support untuk PC ini.",
        )}
      >
        <SystemCheckSettings />
      </PanelCard>

      {isMaster ? (
        <PanelCard
          step="5"
          tone="danger"
          title={tx("Clear data (factory reset)", "Kosongkan data (factory reset)")}
          description={tx(
            "Deletes all store data (SKU, sales, stock, users) and returns to the first-run setup. A safety backup is created first. License and this PC’s pairing stay.",
            "Menghapus semua data toko (SKU, penjualan, stok, pengguna) dan kembali ke setup awal. Cadangan aman dibuat lebih dulu. Lisensi dan pairing PC ini tetap.",
          )}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground flex items-start gap-2 text-sm leading-relaxed">
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              {tx(
                "This cannot be undone without restoring a backup. Owner or superadmin PIN required.",
                "Tidak bisa dibatalkan tanpa memulihkan backup. Wajib PIN owner atau superadmin.",
              )}
            </p>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || resetBusy}
              onClick={() => {
                setResetPhrase("")
                setResetOpen(true)
              }}
            >
              <Trash2Icon className="size-4" />
              {tx("Clear all data…", "Kosongkan semua data…")}
            </Button>
          </div>
        </PanelCard>
      ) : null}

      <OwnerCredentialsDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        title={tx("Confirm restore", "Konfirmasi pemulihan")}
        description={tx(
          `Restore database from ${restoreName}? Current data is saved as a pre_restore copy first. The app may need a moment to reload.`,
          `Pulihkan database dari ${restoreName}? Data saat ini disimpan dulu sebagai cadangan pre_restore. Aplikasi mungkin perlu muat ulang sebentar.`,
        )}
        confirmLabel={tx("Restore now", "Pulihkan sekarang")}
        confirmVariant="destructive"
        confirmTestId="backup-restore-confirm"
        busy={busy}
        onConfirm={onRestore}
      />

      <OwnerCredentialsDialog
        open={s3Open}
        onOpenChange={setS3Open}
        title={tx("Show S3 backups", "Tampilkan backup S3")}
        description={tx("Enter the owner PIN to list and download offsite backups.", "Masukkan PIN pemilik untuk melihat dan mengunduh backup offsite.")}
        confirmLabel={tx("Continue", "Lanjut")}
        busy={busy}
        onConfirm={onListS3}
      />

      <OwnerCredentialsDialog
        open={resetOpen}
        onOpenChange={(open) => {
          if (resetBusy) return
          setResetOpen(open)
          if (!open) setResetPhrase("")
        }}
        title={tx("Confirm factory reset", "Konfirmasi factory reset")}
        description={tx(
          "All business data on this master will be erased. Type KOSONGKAN and enter the owner/superadmin PIN.",
          "Semua data bisnis di PC master ini akan dihapus. Ketik KOSONGKAN dan masukkan PIN owner/superadmin.",
        )}
        confirmLabel={tx("Erase everything", "Hapus semuanya")}
        confirmVariant="destructive"
        confirmTestId="factory-reset-confirm"
        contentTestId="factory-reset-dialog"
        busy={resetBusy}
        onConfirm={onFactoryReset}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="reset-phrase">{tx("Type KOSONGKAN", "Ketik KOSONGKAN")}</Label>
          <Input
            id="reset-phrase"
            value={resetPhrase}
            onChange={(e) => setResetPhrase(e.target.value)}
            autoComplete="off"
            disabled={resetBusy}
            placeholder="KOSONGKAN"
            className="font-mono uppercase"
          />
        </div>
      </OwnerCredentialsDialog>
    </div>
  )
}
