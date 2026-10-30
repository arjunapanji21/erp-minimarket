"use client"

import { useCallback, useEffect, useState } from "react"
import { HardDriveIcon, Loader2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Separator } from "@starter/ui/separator"
import { SystemCheckSettings } from "@/components/system-check-settings"
import { buildSqliteBackupFileName } from "@/lib/cloud-publish"
import { resolveLanDeviceRole } from "@/lib/lan-role-store"
import { useTx } from "@/lib/i18n"

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

/** Tab Backup & Pemulihan: salinan SQLite + Cek & Perbaiki Sistem. */
export function DbBackupPanel() {
  const tx = useTx()
  const isMaster = resolveLanDeviceRole() === "master"
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<string[]>([])

  const refresh = useCallback(async () => {
    if (!isTauri() || !isMaster) return
    try {
      const { invoke } = await import("@tauri-apps/api/core")
      const list = await invoke<string[]>("list_master_backups")
      setFiles(list)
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

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">
          {tx("Backup & recovery", "Backup & pemulihan")}
        </h3>
        <p className="text-muted-foreground text-sm">
          {tx(
            "SQLite copies, restore, and system check/repair for this master PC.",
            "Salinan SQLite, pemulihan, serta cek & perbaiki sistem untuk PC master ini.",
          )}
        </p>
      </div>

      {isMaster ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDriveIcon className="size-4" />
              {tx("SQLite master backup", "Backup SQLite master")}
            </CardTitle>
            <CardDescription>
              {tx(
                "Copies kit-master.db to backups/. Cloud Publish is a sales snapshot — this is the operational restore path.",
                "Menyalin kit-master.db ke backups/. Cloud Publish = snapshot omzet; ini jalur restore operasional.",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <Button type="button" disabled={busy || !isTauri()} onClick={() => void onBackup()}>
              {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
              {tx("Backup now", "Backup sekarang")}
            </Button>
            <div className="grid min-w-[220px] flex-1 gap-1 text-sm">
              <p className="text-muted-foreground">
                {files.length}{" "}
                {tx(
                  "backup files stored (daily ×7, weekly ×4, pre-repair — created & verified automatically).",
                  "file backup tersimpan (harian ×7, mingguan ×4, sebelum perbaikan — dibuat & diverifikasi otomatis).",
                )}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : (
        <p className="text-muted-foreground text-sm">
          {tx(
            "SQLite backup runs on the master PC only. This device is a LAN slave.",
            "Backup SQLite hanya di PC master. Perangkat ini adalah slave LAN.",
          )}
        </p>
      )}

      <Separator />

      <SystemCheckSettings />
    </div>
  )
}
