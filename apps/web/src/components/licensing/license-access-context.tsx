import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react"
import {
  ensureTrialStarted,
  resolveEntitlements,
  type LicenseEntitlements,
} from "@/lib/licensing/entitlements"
import { useLicense, type UseLicense } from "@/lib/licensing/use-license"

type LicenseAccessValue = UseLicense & {
  entitlements: LicenseEntitlements
}

const LicenseAccessContext = createContext<LicenseAccessValue | null>(null)

export function LicenseAccessProvider({ children }: { children: ReactNode }) {
  const license = useLicense()

  const entitlements = useMemo(() => {
    ensureTrialStarted()
    const hwid =
      license.state.phase === "loading"
        ? null
        : (license.state.device?.hwid ?? null)
    const licensedPayload =
      license.state.phase === "licensed" ? license.state.payload : null
    const licensedStatus =
      license.state.phase === "licensed" ? license.state.status : null
    return resolveEntitlements({
      hwid,
      licensedPayload,
      licensedStatus,
    })
  }, [license.state])

  const value = useMemo(
    () => ({ ...license, entitlements }),
    [license, entitlements],
  )

  useEffect(() => {
    try {
      localStorage.setItem(
        "starter.license.canAddOutlet",
        entitlements.canAddOutlet ? "1" : "0",
      )
      if (license.state.phase !== "loading" && license.state.device?.hwid) {
        localStorage.setItem(
          "starter.license.lastHwid",
          license.state.device.hwid,
        )
      }
    } catch {
      /* ignore */
    }
  }, [entitlements.canAddOutlet, license.state])

  if (license.state.phase === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <p className="text-muted-foreground text-sm">Memeriksa lisensi…</p>
      </div>
    )
  }

  return (
    <LicenseAccessContext.Provider value={value}>
      {children}
    </LicenseAccessContext.Provider>
  )
}

function useLicenseAccessValue(): LicenseAccessValue {
  const ctx = useContext(LicenseAccessContext)
  if (!ctx) {
    throw new Error("useLicenseAccess must be used within LicenseAccessProvider")
  }
  return ctx
}

export function useLicenseAccess(): LicenseEntitlements {
  return useLicenseAccessValue().entitlements
}

export function useLicenseReadOnly(): boolean {
  return useLicenseAccess().mode === "readonly"
}

export function useCanAddOutlet(): boolean {
  return useLicenseAccess().canAddOutlet
}

/** Shared license API (activate/state) — sama instance dengan entitlements. */
export function useSharedLicense(): UseLicense {
  const { entitlements: _e, ...license } = useLicenseAccessValue()
  return license
}
