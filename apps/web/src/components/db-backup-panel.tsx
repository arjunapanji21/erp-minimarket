"use client"

import { useCallback, useEffect, useState } from "react"
import { HardDriveIcon, Loader2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { buildSqliteBackupFileName } from "@/lib/cloud-publish"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import { useTx } from "@/lib/i18n"

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export function DbBackupPanel() {
  const tx = useTx()
  const isMaster = resolveLanDeviceRole() === "master"
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<string[]>([])
  const [selected, setSelected] = useState<string>("")

  const refresh = useCallback(async () => {
    if (!isTauri() || !isMaster) return
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const list = await invoke<string[]>("list_master_backups")
      setFiles(list)
      setSelected((prev) => (prev && list.includes(prev) ? prev : list[0] ?? ""))
    } catch {
      setFiles([])
    }
  }, [isMaster])

  useEffect(() => {
    void refresh()
  }, [refresh])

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
    if (!selected) {
      toast.error(tx("Select a backup file", "Pilih file backup"))
      return
    }
    if (
      !window.confirm(
        tx(
          "Restore will replace kit-master.db. Restart the app after restore. Continue?",
          "Restore akan mengganti kit-master.db. Restart aplikasi setelah restore. Lanjutkan?",
        ),
      )
    ) {
      return
    }
    setBusy(true)
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const path = await invoke<string>("restore_master_db", { filename: selected })
      toast.success(
        tx("Restored — please restart the app", "Dipulihkan — silakan restart aplikasi") +
          `: ${path}`,
      )
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  if (!isMaster) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HardDriveIcon className="size-4" />
          {tx("SQLite master backup", "Backup SQLite master")}
        </CardTitle>
        <CardDescription>
          {tx(
            "Copies kit-master.db to backups/backup_outlet_yyyymmdd_hhiiss.db. Cloud Publish is a sales snapshot — this is the operational restore path.",
            "Menyalin kit-master.db ke backups/backup_outlet_yyyymmdd_hhiiss.db. Cloud Publish = snapshot omzet; ini jalur restore operasional.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <Button type="button" disabled={busy || !isTauri()} onClick={() => void onBackup()}>
          {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
          {tx("Backup now", "Backup sekarang")}
        </Button>
        <div className="grid min-w-[220px] flex-1 gap-1.5">
          <Select value={selected || undefined} onValueChange={setSelected}>
            <SelectTrigger>
              <SelectValue placeholder={tx("Choose backup…", "Pilih backup…")} />
            </SelectTrigger>
            <SelectContent>
              {files.map((f) => (
                <SelectItem key={f} value={f}>
                  {f}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !selected || !isTauri()}
          onClick={() => void onRestore()}
        >
          {tx("Restore", "Pulihkan")}
        </Button>
      </CardContent>
    </Card>
  )
}
