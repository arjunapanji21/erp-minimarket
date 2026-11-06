import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { DownloadIcon } from "lucide-react"
import { canManageAppUpdates } from "@/lib/access-control"
import {
  getAppUpdateSnapshot,
  subscribeAppUpdate,
} from "@/lib/app-update"

/** Pita untuk pemilik/admin bila ada versi baru. Kasir tidak melihatnya. */
export function AppUpdateBanner() {
  const [allowed, setAllowed] = useState(() => canManageAppUpdates())
  const [update, setUpdate] = useState(getAppUpdateSnapshot)

  useEffect(() => {
    const syncRole = () => setAllowed(canManageAppUpdates())
    syncRole()
    window.addEventListener("starter:session", syncRole)
    window.addEventListener("starter:roles-changed", syncRole)
    return () => {
      window.removeEventListener("starter:session", syncRole)
      window.removeEventListener("starter:roles-changed", syncRole)
    }
  }, [])

  useEffect(() => subscribeAppUpdate(() => setUpdate(getAppUpdateSnapshot())), [])

  if (!allowed || update.phase !== "available" || !update.nextVersion) return null

  return (
    <div
      role="status"
      data-testid="app-update-banner"
      className="flex items-start gap-2 border-b border-sky-500/40 bg-sky-500/10 px-4 py-2 text-sm text-sky-950 dark:text-sky-100"
    >
      <DownloadIcon className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0">
        Pembaruan {update.nextVersion} tersedia. Pasang dulu di PC master, lalu di PC kasir.{" "}
        <Link to="/settings?tab=updates" className="font-medium underline">
          Buka Pembaruan aplikasi
        </Link>
      </p>
    </div>
  )
}
