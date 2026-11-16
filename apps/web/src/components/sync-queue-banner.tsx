"use client"

import * as React from "react"
import { AlertTriangleIcon } from "lucide-react"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { getFailingCollections, subscribeSyncQueue } from "@/lib/sync-queue-status"
import { useTx } from "@/lib/i18n"

/** Slave: perubahan yang belum terkirim ke master (dicoba ulang otomatis tiap 15 dtk). */
export function SyncQueueBanner() {
  const tx = useTx()
  const failing = React.useSyncExternalStore(subscribeSyncQueue, getFailingCollections, () => [])
  if (!isLanSlaveDevice() || failing.length === 0) return null
  return (
    <div
      role="status"
      data-testid="sync-queue-banner"
      className="flex items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm"
    >
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <span>
        {tx(
          "Changes not yet sent to the master — retrying automatically. Do not close the app:",
          "Perubahan belum terkirim ke master — dicoba ulang otomatis. Jangan tutup aplikasi:",
        )}{" "}
        <code className="text-xs">{failing.join(", ")}</code>
      </span>
    </div>
  )
}
