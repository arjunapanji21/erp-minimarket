"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  DatabaseBackupIcon,
  HardDriveIcon,
  Loader2Icon,
  RotateCcwIcon,
} from "lucide-react"
import { toast } from "sonner"
import { formatRestoreFailure } from "@/lib/db-epoch"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Separator } from "@starter/ui/separator"
import { LegacyImportPanel } from "@/components/legacy-import-panel"
import { SystemCheckSettings } from "@/components/system-check-settings"
import { buildSqliteBackupFileName } from "@/lib/cloud-publish"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import { SystemApi } from "@/lib/system-check"
import { useTx } from "@/lib/i18n"

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

function Section({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <section className="space-y-3">
      <div className="space-y-1">
        <h4 className="text-base font-medium">{title}</h4>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      {children}
    </section>
  )
}

/** Tab Backup & Pemulihan: salinan SQLite + restore + migrasi pack + Cek & Perbaiki Sistem. */
export function DbBackupPanel() {
  const tx = useTx()
  const isMaster = resolveLanDeviceRole() === "master"
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<string[]>([])
  const [backupsDir, setBackupsDir] = useState("")
  const [selectedBackup, setSelectedBackup] = useState("")
  const [ownerUsername, setOwnerUsername] = useState("owner")
  const [ownerPin, setOwnerPin] = useState("")
  const [externalDbPath, setExternalDbPath] = useState("")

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

  async function ensureApiAuthed(): Promise<SystemApi> {
    const api = SystemApi.forThisDevice()
    if (!api) throw new Error("API master tidak tersedia")
    if (!ownerPin.trim()) throw new Error("PIN pemilik wajib diisi")
    if (!api.token) await api.auth(ownerUsername.trim() || "owner", ownerPin.trim())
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

  async function onRestore() {
    const name = selectedBackup.trim()
    if (!name) {
      toast.error(tx("Select a backup first", "Pilih file backup dulu"))
      return
    }
    if (
      !window.confirm(
        tx(
          `Restore database from ${name}? Current data is saved as a pre_restore copy first. The app may need a moment to reload.`,
          `Pulihkan database dari ${name}? Data saat ini disimpan dulu sebagai cadangan pre_restore. Aplikasi mungkin perlu muat ulang sebentar.`,
        ),
      )
    ) {
      return
    }
    setBusy(true)
    try {
      const api = SystemApi.forThisDevice()
      if (api) {
        const authed = await ensureApiAuthed()
        const out = await authed.restore(name, ownerPin.trim())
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
      } else if (isTauri()) {
        if (!ownerPin.trim()) throw new Error("PIN pemilik wajib diisi")
        const { invoke } = await import("@tauri-apps/api/core")
        await invoke<string>("restore_master_db", { filename: name })
        toast.success(tx("Database restored — reloading…", "Database dipulihkan — memuat ulang…"))
      } else {
        throw new Error("Pemulihan hanya di PC master desktop")
      }
      setOwnerPin("")
      const { reloadAppAfterRestore } = await import("@/lib/db-epoch-client")
      await reloadAppAfterRestore()
      return
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  async function onImportDbFromPath() {
    const path = externalDbPath.trim()
    if (!path) {
      toast.error(
        tx(
          "Paste the full path to a .db file (e.g. from USB)",
          "Tempel path lengkap file .db (mis. dari USB)",
        ),
      )
      return
    }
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
      const staged = await invoke<string>("stage_imported_backup_from_path", {
        path,
        suggestedName: path.split(/[/\\]/).pop() ?? "import.db",
      })
      setSelectedBackup(staged)
      setExternalDbPath("")
      toast.success(
        tx(
          `File staged as ${staged}. Enter owner PIN and press Restore.`,
          `File disiapkan sebagai ${staged}. Isi PIN pemilik lalu tekan Pulihkan.`,
        ),
      )
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const selectable = files.filter((n) => !n.startsWith("pre_restore_"))

  return (
    <div className="mx-auto max-w-3xl space-y-10">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">{tx("Backup & recovery", "Backup & pemulihan")}</h3>
        <p className="text-muted-foreground text-sm">
          {tx(
            "One place for SQLite copies, restore, import from a previous app, and system repair on this master PC.",
            "Satu tempat untuk salinan SQLite, pemulihan, impor dari aplikasi lama, dan perbaikan sistem di PC master ini.",
          )}
        </p>
      </div>

      {isMaster ? (
        <>
          <Section
            title={tx("1. Backup now", "1. Cadangkan sekarang")}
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
                {selectable.length}{" "}
                {tx(
                  "backup files (daily ×7, weekly ×4, pre-repair).",
                  "file backup (harian ×7, mingguan ×4, sebelum perbaikan).",
                )}
              </p>
            </div>
            {backupsDir ? (
              <p className="text-muted-foreground break-all font-mono text-xs" title={backupsDir}>
                {tx("Location", "Lokasi")}: {backupsDir}
              </p>
            ) : null}
          </Section>

          <Separator />

          <Section
            title={tx("2. Restore", "2. Pulihkan")}
            description={tx(
              "Pick a verified backup on this PC, or stage a .db from USB / another master. Owner PIN is required once for restore and legacy import below.",
              "Pilih backup terverifikasi di PC ini, atau siapkan .db dari USB / master lain. PIN pemilik dipakai sekali untuk pemulihan dan impor di bawah.",
            )}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="bk-user">{tx("Owner username", "Username pemilik")}</Label>
                <Input
                  id="bk-user"
                  value={ownerUsername}
                  onChange={(e) => setOwnerUsername(e.target.value)}
                  autoComplete="username"
                  disabled={busy}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="bk-pin">{tx("Owner PIN", "PIN pemilik")}</Label>
                <Input
                  id="bk-pin"
                  type="password"
                  inputMode="numeric"
                  value={ownerPin}
                  onChange={(e) => setOwnerPin(e.target.value)}
                  autoComplete="current-password"
                  disabled={busy}
                />
              </div>
            </div>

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

            <div className="grid gap-1.5">
              <Label htmlFor="bk-ext-path">
                {tx("Or import .db from path (USB / other PC)", "Atau impor .db dari path (USB / PC lain)")}
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="bk-ext-path"
                  value={externalDbPath}
                  onChange={(e) => setExternalDbPath(e.target.value)}
                  placeholder={String.raw`E:\backup_toko.db`}
                  disabled={busy || !isTauri()}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !isTauri() || !externalDbPath.trim()}
                  onClick={() => void onImportDbFromPath()}
                >
                  <DatabaseBackupIcon className="size-4" />
                  {tx("Stage file", "Siapkan file")}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                disabled={busy || !selectedBackup}
                onClick={() => void onRestore()}
              >
                {busy ? <Loader2Icon className="size-4 animate-spin" /> : <RotateCcwIcon className="size-4" />}
                {tx("Restore selected", "Pulihkan yang dipilih")}
              </Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void refresh()}>
                {tx("Refresh list", "Muat ulang daftar")}
              </Button>
            </div>
          </Section>

          <Separator />

          <Section
            title={tx("3. Import from a previous app", "3. Impor dari aplikasi lama")}
            description={tx(
              "Software Minimarket (.sql), iPOS5, or a LUNAKERAS pack. Catalog goes to the master; old sales stay in the read-only archive.",
              "Software Minimarket (.sql), iPOS5, atau pack LUNAKERAS. Katalog masuk master; penjualan lama tetap di arsip baca-saja.",
            )}
          >
            <LegacyImportPanel
              ownerUsername={ownerUsername}
              ownerPin={ownerPin}
              busy={busy}
              setBusy={setBusy}
            />
          </Section>
        </>
      ) : (
        <p className="text-muted-foreground text-sm">
          {tx(
            "SQLite backup runs on the master PC only. This device is a LAN slave.",
            "Backup SQLite hanya di PC master. Perangkat ini adalah slave LAN.",
          )}
        </p>
      )}

      <Separator />

      <Section
        title={tx("4. System check & repair", "4. Cek & perbaiki sistem")}
        description={tx(
          "Health checks, automatic repair, and support package for this PC.",
          "Pemeriksaan kesehatan, perbaikan otomatis, dan paket support untuk PC ini.",
        )}
      >
        <SystemCheckSettings />
      </Section>
    </div>
  )
}
