import { useSyncExternalStore } from "react"
import {
  getDefaultEnabledModules,
  getErpModulesSnapshot,
  subscribeErpModules,
  type EnabledErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules"

export function useEnabledErpModules(): EnabledErpModules {
  const snapshot = useSyncExternalStore(
    subscribeErpModules,
    getErpModulesSnapshot,
    () => JSON.stringify(getDefaultEnabledModules()),
  )
  return JSON.parse(snapshot) as EnabledErpModules
}

export function useIsErpModuleEnabled(moduleId: ErpModuleId): boolean {
  const enabled = useEnabledErpModules()
  return enabled[moduleId] !== false
}
