import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react"

export type SidebarCollapsible = "offcanvas" | "icon" | "none"
export type SidebarVariant = "inset" | "sidebar" | "floating"

const COLLAPSIBLE_KEY = "starter.layout.collapsible"
const VARIANT_KEY = "starter.layout.variant"

const DEFAULT_VARIANT: SidebarVariant = "inset"
const DEFAULT_COLLAPSIBLE: SidebarCollapsible = "icon"

type LayoutContextValue = {
  resetLayout: () => void
  defaultCollapsible: SidebarCollapsible
  collapsible: SidebarCollapsible
  setCollapsible: (collapsible: SidebarCollapsible) => void
  defaultVariant: SidebarVariant
  variant: SidebarVariant
  setVariant: (variant: SidebarVariant) => void
}

const LayoutContext = createContext<LayoutContextValue | null>(null)

function readStorage<T extends string>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return (value as T) || fallback
  } catch {
    return fallback
  }
}

export function LayoutProvider({ children }: { children: ReactNode }) {
  const [collapsible, setCollapsibleState] = useState<SidebarCollapsible>(() =>
    readStorage(COLLAPSIBLE_KEY, DEFAULT_COLLAPSIBLE),
  )
  const [variant, setVariantState] = useState<SidebarVariant>(() =>
    readStorage(VARIANT_KEY, DEFAULT_VARIANT),
  )

  const setCollapsible = useCallback((next: SidebarCollapsible) => {
    setCollapsibleState(next)
    localStorage.setItem(COLLAPSIBLE_KEY, next)
  }, [])

  const setVariant = useCallback((next: SidebarVariant) => {
    setVariantState(next)
    localStorage.setItem(VARIANT_KEY, next)
  }, [])

  const resetLayout = useCallback(() => {
    setCollapsible(DEFAULT_COLLAPSIBLE)
    setVariant(DEFAULT_VARIANT)
  }, [setCollapsible, setVariant])

  const value = useMemo(
    () => ({
      resetLayout,
      defaultCollapsible: DEFAULT_COLLAPSIBLE,
      collapsible,
      setCollapsible,
      defaultVariant: DEFAULT_VARIANT,
      variant,
      setVariant,
    }),
    [collapsible, resetLayout, setCollapsible, setVariant, variant],
  )

  return (
    <LayoutContext.Provider value={value}>{children}</LayoutContext.Provider>
  )
}

export function useLayout() {
  const context = useContext(LayoutContext)
  if (!context) {
    throw new Error("useLayout must be used within a LayoutProvider")
  }
  return context
}
