import { Navigate, useLocation } from "react-router-dom"
import { useEnabledErpModules } from "@/hooks/use-enabled-erp-modules"
import { isPathAllowed } from "@/lib/erp-modules"

/**
 * Redirects to the dashboard when the current path belongs to a disabled module.
 */
export function ErpModuleGuard({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  const enabled = useEnabledErpModules()

  if (!isPathAllowed(pathname, enabled)) {
    return <Navigate to="/dashboard" replace />
  }

  return children
}
