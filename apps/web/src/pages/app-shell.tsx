import gsap from "gsap"
import * as React from "react"
import { Navigate, Outlet } from "react-router-dom"
import {
  AppSidebar,
  CloseSidebarOnNavigate,
} from "@/components/app-sidebar"
import { ErpModuleGuard } from "@/components/erp-module-guard"
import { SiteCredit } from "@/components/site-credit"
import { SiteHeader } from "@/components/site-header"
import { SmartSearchProvider } from "@/components/smart-search"
import { SidebarInset, SidebarProvider } from "@starter/ui/sidebar"
import {
  ShellEntranceProvider,
  useShellEntrance,
} from "@/context/shell-entrance-provider"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { isAuthenticated } from "@/lib/auth"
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
  if (sidebar || inset) {
    gsap.set([sidebar, inset].filter(Boolean), { clearProps: "all" })
  }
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
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />
  }

  // Reset singleton when leaving the authenticated shell (e.g. logout).
  React.useEffect(() => {
    return () => {
      activeShellEntrance?.kill()
      activeShellEntrance = null
      restoreShellVisibility()
    }
  }, [])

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
          <AppSidebar />
          <SidebarInset className="min-h-0">
            <SiteHeader />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <ErpModuleGuard>
                <Outlet />
              </ErpModuleGuard>
              <SiteCredit className="mt-auto shrink-0 px-4 py-4 print:hidden lg:px-6" />
            </div>
          </SidebarInset>
        </SmartSearchProvider>
      </SidebarProvider>
    </ShellEntranceProvider>
  )
}
