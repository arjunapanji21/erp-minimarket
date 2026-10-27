import * as React from "react"
import { Navigate, useLocation } from "react-router-dom"
import { useEnabledErpModules } from "@/hooks/use-enabled-erp-modules"
import { canAccessPath, defaultHomePathForRole, resolveCurrentRole } from "@/lib/access-control"
import { getSession } from "@/lib/auth"
import { isPathAllowed } from "@/lib/erp-modules"

/**
 * Blocks routes when the workspace module is disabled or the user lacks RBAC permission.
 */
export function ErpModuleGuard({ children }: { children: React.ReactNode }) {
  const { pathname, search } = useLocation()
  const enabled = useEnabledErpModules()
  // Re-render saat logout agar tidak “macet” di halaman lama dengan sesi kosong.
  const [, setEpoch] = React.useState(0)
  React.useEffect(() => {
    const bump = () => setEpoch((n) => n + 1)
    window.addEventListener("starter:session", bump)
    return () => window.removeEventListener("starter:session", bump)
  }, [])

  const session = getSession()
  if (!session?.email) {
    return <Navigate to="/login" replace />
  }

  const path = pathname.replace(/\/+$/, "") || "/"
  const role = resolveCurrentRole(session)
  const fallback = defaultHomePathForRole(role)

  if (!isPathAllowed(path, enabled)) {
    return <Navigate to={fallback} replace />
  }

  if (!canAccessPath(path, search, { session, enabledModules: enabled })) {
    // Hindari loop bila landing sendiri tidak diizinkan.
    const safe =
      canAccessPath(fallback, "", { session, enabledModules: enabled })
        ? fallback
        : canAccessPath("/pos", "", { session, enabledModules: enabled })
          ? "/pos"
          : "/login"
    if (path === safe.split("?")[0]) {
      return <Navigate to="/login" replace />
    }
    return <Navigate to={safe} replace />
  }

  return children
}
