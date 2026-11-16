import gsap from "gsap"
import * as React from "react"
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom"
import { ModuleDataGate } from "@/components/module-data-gate"
import { RouteFallback } from "@/components/route-fallback"
import {
  AppSidebar,
  CloseSidebarOnNavigate,
} from "@/components/app-sidebar"
import { ErpModuleGuard } from "@/components/erp-module-guard"
import { SiteCredit } from "@/components/site-credit"
import { SiteHeader } from "@/components/site-header"
import { SmartSearchProvider } from "@/components/smart-search"
import { HeavyWorkBanner } from "@/components/heavy-work-banner"
import { LicenseReadonlyBanner } from "@/components/licensing/license-readonly-banner"
import { AppUpdateBanner } from "@/components/app-update-banner"
import { SidecarHealthBanner } from "@/components/sidecar-health-banner"
import { StoreSyncBanner } from "@/components/store-sync-banner"
import { SyncQueueBanner } from "@/components/sync-queue-banner"
import { useLicenseReadOnly } from "@/components/licensing/license-access-context"
import { SidebarInset, SidebarProvider } from "@starter/ui/sidebar"
import { cn } from "@/lib/utils"
import {
  ShellEntranceProvider,
  useShellEntrance,
} from "@/context/shell-entrance-provider"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { isAuthenticated } from "@/lib/auth"
import { needsBrowserPairing } from "@/lib/lan-role-store"
import { startSessionIdleWatch } from "@/lib/session-idle"
import { needsSetup } from "@/lib/setup-store"
import { entrance } from "@/lib/page-motion"

/** Survives React Strict Mode remount so the timeline isn't killed mid-flight. */
let activeShellEntrance: gsap.core.Timeline | null = null

function restoreShellVisibility() {
  const sidebar = document.querySelector<HTMLElement>(
    '[data-slot="sidebar-container"]',
  )
  const inset = document.querySelector<HTMLElement>(
    '[data-slot="sidebar-inset"]',
  )
  const targets = [sidebar, inset].filter(Boolean) as HTMLElement[]
  if (targets.length === 0) return
  // Pastikan chrome tetap bisa diklik walau timeline GSAP terputus (HMR / Strict Mode).
  gsap.set(targets, {
    autoAlpha: 1,
    x: 0,
    y: 0,
    pointerEvents: "auto",
    clearProps: "opacity,visibility,transform,pointerEvents",
  })
}

function ShellEntranceEffects() {
  const reducedMotion = usePrefersReducedMotion()
  const { isEntering, markReady } = useShellEntrance()

  React.useLayoutEffect(() => {
    if (reducedMotion || !isEntering) {
      restoreShellVisibility()
      markReady()
      return
    }

    // Already playing from a previous mount in this page load.
    if (activeShellEntrance) {
      return
    }

    let cancelled = false

    // Defer so Strict Mode's immediate unmount cancels before GSAP starts.
    const timer = window.setTimeout(() => {
      if (cancelled || activeShellEntrance) return

      const sidebar = document.querySelector<HTMLElement>(
        '[data-slot="sidebar-container"]',
      )
      // Rounded top-left content wrapper only — not inner page content.
      const inset = document.querySelector<HTMLElement>(
        '[data-slot="sidebar-inset"]',
      )

      if (!sidebar || !inset) {
        markReady()
        return
      }

      gsap.set(sidebar, { autoAlpha: 0, x: -16 })
      gsap.set(inset, { autoAlpha: 0, y: 28 })

      const timeline = gsap.timeline({
        defaults: { ease: "power3.out" },
        onComplete: () => {
          activeShellEntrance = null
          restoreShellVisibility()
          markReady()
        },
      })

      activeShellEntrance = timeline

      // 1) Sidebar chrome first
      timeline.to(sidebar, {
        autoAlpha: 1,
        x: 0,
        duration: entrance.sidebarDuration,
      })

      // 2) Then the rounded content panel
      timeline.to(
        inset,
        {
          autoAlpha: 1,
          y: 0,
          duration: entrance.contentDuration,
        },
        entrance.contentDelay,
      )
    }, 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      // Do not kill activeShellEntrance — let it finish across Strict Mode remount.
    }
  }, [isEntering, markReady, reducedMotion])

  return null
}

export function AppShell() {
  // Subscribe ke sesi agar logout memicu re-render + redirect (bukan hanya NavUser).
  const [, setSessionEpoch] = React.useState(0)
  React.useEffect(() => {
    const bump = () => setSessionEpoch((n) => n + 1)
    window.addEventListener("starter:session", bump)
    window.addEventListener("storage", bump)
    return () => {
      window.removeEventListener("starter:session", bump)
      window.removeEventListener("storage", bump)
    }
  }, [])

  if (needsSetup()) {
    return <Navigate to="/setup" replace />
  }
  // #68: browser LAN tanpa token perangkat → pairing klaim dulu.
  if (needsBrowserPairing()) {
    return <Navigate to="/pair-browser" replace />
  }
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />
  }

  return <AuthenticatedShell />
}

function AuthenticatedShell() {
  const readOnly = useLicenseReadOnly()
  const location = useLocation()
  const navigate = useNavigate()
  const lockContent =
    readOnly && !location.pathname.startsWith("/settings")

  React.useEffect(() => {
    return () => {
      activeShellEntrance?.kill()
      activeShellEntrance = null
      restoreShellVisibility()
    }
  }, [])

  // Phase 5: ukur p95 buka rute (aktifkan KIT_PERF_GUARD=1).
  React.useEffect(() => {
    let cancelled = false
    void import("@/lib/perf-telemetry").then(({ markPageOpen }) => {
      if (cancelled) return
      markPageOpen(location.pathname)
      // Selesai setelah paint berikutnya.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) markPageOpen(location.pathname)
        })
      })
    })
    return () => {
      cancelled = true
    }
  }, [location.pathname])

  React.useEffect(() => {
    const onSession = () => {
      if (!isAuthenticated()) {
        restoreShellVisibility()
        activeShellEntrance?.kill()
        activeShellEntrance = null
        navigate("/login", { replace: true })
      }
    }
    window.addEventListener("starter:session", onSession)
    return () => window.removeEventListener("starter:session", onSession)
  }, [navigate])

  // Sesi tidak auto-logout karena idle (SESSION_IDLE_MS=0). Hanya Keluar yang
  // clearSession → starter:session → redirect /login di effect di atas.
  React.useEffect(() => startSessionIdleWatch(), [])

  return (
    <ShellEntranceProvider>
      <SidebarProvider
        className="h-svh overflow-hidden"
        style={
          {
            "--sidebar-width": "calc(var(--spacing) * 60)",
            "--header-height": "calc(var(--spacing) * 12)",
          } as React.CSSProperties
        }
      >
        <SmartSearchProvider>
          <CloseSidebarOnNavigate />
          <ShellEntranceEffects />
          {/* z-40: chrome desktop di atas inset. Mobile Sheet memaksa z-50 lagi di Sidebar
              agar className ini tidak menenggelamkan panel di bawah overlay. */}
          <AppSidebar className="z-40" />
          <SidebarInset className="relative z-0 min-h-0 overflow-hidden">
            <LicenseReadonlyBanner />
            <AppUpdateBanner />
            <SidecarHealthBanner />
            <StoreSyncBanner />
            <SyncQueueBanner />
            <HeavyWorkBanner />
            <SiteHeader />
            {/*
              Konten scroll terpisah dari credit: footer selalu di bawah inset
              (tidak ikut mengambang di tengah halaman panjang seperti Settings).
            */}
            <div
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
                lockContent && "pointer-events-none select-none opacity-90",
              )}
              aria-disabled={lockContent || undefined}
              data-license-readonly={lockContent ? "true" : undefined}
            >
              <ErpModuleGuard>
                <ModuleDataGate>
                  <React.Suspense fallback={<RouteFallback />}>
                    <Outlet />
                  </React.Suspense>
                </ModuleDataGate>
              </ErpModuleGuard>
            </div>
            <SiteCredit className="shrink-0 border-t bg-background px-4 py-3 print:hidden lg:px-6" />
          </SidebarInset>
        </SmartSearchProvider>
      </SidebarProvider>
    </ShellEntranceProvider>
  )
}
