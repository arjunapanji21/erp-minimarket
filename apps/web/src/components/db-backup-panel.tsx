"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import {
  DatabaseBackupIcon,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { LegacyImportPanel } from "@/components/legacy-import-panel"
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
  const [ownerUsername, setOwnerUsername] = useState("owner")
  const [ownerPin, setOwnerPin] = useState("")
  const [externalDbPath, setExternalDbPath] = useState("")
  const [resetOpen, setResetOpen] = useState(false)
  const [resetPin, setResetPin] = useState("")
  const [resetPhrase, setResetPhrase] = useState("")
  const [resetBusy, setResetBusy] = useState(false)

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

  async function onFactoryReset() {
    const pin = resetPin.trim()
    const phrase = resetPhrase.trim().toUpperCase().replace(/\s+/g, "")
    if (!/^\d{4,6}$/.test(pin)) {
      toast.error(tx("Enter the owner / superadmin PIN", "Isi PIN owner / superadmin"))
      return
    }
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
      await api.auth(ownerUsername.trim() || "owner", pin)
      const out = await api.factoryReset(ownerUsername.trim() || "owner", pin, "KOSONGKAN")
      if (!out.ok) throw new Error(out.message || "Pengosongan gagal")
      toast.success(
        tx(
          `Data cleared. Safety backup: ${out.preReset}. Opening setup…`,
          `Data dikosongkan. Cadangan aman: ${out.preReset}. Membuka setup…`,
        ),
      )
      setResetOpen(false)
      setResetPin("")
      setResetPhrase("")
      setOwnerPin("")
      await reloadAppAfterFactoryReset()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setResetBusy(false)
    }
  }

  const selectable = files.filter((n) => !n.startsWith("pre_restore_"))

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
          <div className="grid gap-3 rounded-xl border bg-muted/30 p-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="bk-user">{tx("Owner username", "Username pemilik")}</Label>
              <Input
                id="bk-user"
                value={ownerUsername}
                onChange={(e) => setOwnerUsername(e.target.value)}
                autoComplete="username"
                disabled={busy || resetBusy}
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
                disabled={busy || resetBusy}
                placeholder="••••"
              />
            </div>
            <p className="text-muted-foreground sm:col-span-2 text-xs leading-relaxed">
              {tx(
                "Used once for restore and legacy import on this page. Factory reset asks for the PIN again in its own dialog.",
                "Dipakai sekali untuk pemulihan dan impor di halaman ini. Factory reset meminta PIN lagi di dialognya sendiri.",
              )}
            </p>
          </div>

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
                  "backup files (daily ×7, weekly ×4, pre-repair).",
                  "file backup (harian ×7, mingguan ×4, sebelum perbaikan).",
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
              "Pick a verified backup on this PC, or stage a .db from USB / another master.",
              "Pilih backup terverifikasi di PC ini, atau siapkan .db dari USB / master lain.",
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

            <div className="flex flex-wrap gap-2 pt-1">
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
          </PanelCard>

          <PanelCard
            step="3"
            title={tx("Import from a previous app", "Impor dari aplikasi lama")}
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
          </PanelCard>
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
                setResetPin("")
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

      <Dialog
        open={resetOpen}
        onOpenChange={(open) => {
          if (resetBusy) return
          setResetOpen(open)
        }}
      >
        <DialogContent className="sm:max-w-md" data-testid="factory-reset-dialog">
          <DialogHeader>
            <DialogTitle>{tx("Confirm factory reset", "Konfirmasi factory reset")}</DialogTitle>
            <DialogDescription>
              {tx(
                "All business data on this master will be erased. Type KOSONGKAN and enter the owner/superadmin PIN.",
                "Semua data bisnis di PC master ini akan dihapus. Ketik KOSONGKAN dan masukkan PIN owner/superadmin.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-1">
            <div className="grid gap-1.5">
              <Label htmlFor="reset-phrase">
                {tx('Type KOSONGKAN', "Ketik KOSONGKAN")}
              </Label>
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
            <div className="grid gap-1.5">
              <Label htmlFor="reset-user">{tx("Owner username", "Username pemilik")}</Label>
              <Input
                id="reset-user"
                value={ownerUsername}
                onChange={(e) => setOwnerUsername(e.target.value)}
                autoComplete="username"
                disabled={resetBusy}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="reset-pin">{tx("Owner / superadmin PIN", "PIN owner / superadmin")}</Label>
              <Input
                id="reset-pin"
                type="password"
                inputMode="numeric"
                value={resetPin}
                onChange={(e) => setResetPin(e.target.value)}
                autoComplete="current-password"
                disabled={resetBusy}
                placeholder="••••"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={resetBusy}
              onClick={() => setResetOpen(false)}
            >
              {tx("Cancel", "Batal")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={resetBusy}
              data-testid="factory-reset-confirm"
              onClick={() => void onFactoryReset()}
            >
              {resetBusy ? <Loader2Icon className="size-4 animate-spin" /> : <Trash2Icon className="size-4" />}
              {tx("Erase everything", "Hapus semuanya")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
