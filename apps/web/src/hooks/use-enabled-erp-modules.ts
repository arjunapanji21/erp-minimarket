import { useSyncExternalStore } from "react"
import {
  getDefaultEnabledModules,
  getDefaultEnabledModuleItems,
  getErpModulesSnapshot,
  isModuleItemEnabled,
  loadEnabledModuleItems,
  loadEnabledModules,
  subscribeErpModules,
  type EnabledErpModuleItems,
  type EnabledErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules"

function parseSnapshot(snapshot: string): {
  modules: EnabledErpModules
  items: EnabledErpModuleItems
} {
  try {
    const parsed = JSON.parse(snapshot) as {
      modules?: EnabledErpModules
      items?: EnabledErpModuleItems
    }
    if (parsed?.modules) {
      return {
        modules: parsed.modules,
        items: parsed.items ?? getDefaultEnabledModuleItems(),
      }
    }
  } catch {
    /* fall through */
  }
  return {
    modules: getDefaultEnabledModules(),
    items: getDefaultEnabledModuleItems(),
  }
}

export function useEnabledErpModules(): EnabledErpModules {
  const snapshot = useSyncExternalStore(
    subscribeErpModules,
    getErpModulesSnapshot,
    () =>
      JSON.stringify({
        modules: getDefaultEnabledModules(),
        items: getDefaultEnabledModuleItems(),
      }),
  )
  return parseSnapshot(snapshot).modules
}

export function useEnabledErpModuleItems(): EnabledErpModuleItems {
  const snapshot = useSyncExternalStore(
    subscribeErpModules,
    getErpModulesSnapshot,
    () =>
      JSON.stringify({
        modules: getDefaultEnabledModules(),
        items: getDefaultEnabledModuleItems(),
      }),
  )
  return parseSnapshot(snapshot).items
}

export function useIsErpModuleEnabled(moduleId: ErpModuleId): boolean {
  const enabled = useEnabledErpModules()
  return enabled[moduleId] !== false
}

export function useIsErpModuleItemEnabled(
  moduleId: ErpModuleId,
  itemId: string,
): boolean {
  useSyncExternalStore(subscribeErpModules, getErpModulesSnapshot, getErpModulesSnapshot)
  return isModuleItemEnabled(
    moduleId,
    itemId,
    loadEnabledModules(),
    loadEnabledModuleItems(),
  )
}
