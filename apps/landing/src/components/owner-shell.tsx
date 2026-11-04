"use client"

import type { CSSProperties, ReactNode } from "react"
import { SidebarInset, SidebarProvider } from "@starter/ui/sidebar"
import { TooltipProvider } from "@starter/ui/tooltip"
import type { PublicSiteData } from "@/lib/public-site"
import { ownerShellThemeStyle } from "@/lib/storefront-theme"
import { BRAND_NAME } from "@/lib/site"
import { OwnerSidebar } from "./owner-sidebar"
import { OwnerSiteHeader } from "./owner-site-header"

const LUNA_KERAS_URL = "https://www.lunakeras.com"

type Props = {
  site: PublicSiteData
  publishedLabel?: string
  crumbs?: { label: string; href?: string }[]
  children: ReactNode
}

/** Shell dashboard owner — pola sama ERP: SidebarProvider inset + header + credit. */
export function OwnerShell({
  site,
  publishedLabel,
  crumbs = [
    { label: "Beranda", href: "/" },
    { label: "Dasbor", href: "/owner" },
    { label: "Ringkasan" },
  ],
  children,
}: Props) {
  const storeName = site.config.storeName || BRAND_NAME
  const themeStyle = ownerShellThemeStyle(site)

  return (
    <TooltipProvider>
      <SidebarProvider
        className="h-svh overflow-hidden text-foreground"
        style={
          {
            ...themeStyle,
          } as CSSProperties
        }
        data-theme-color={site.config.theme?.themeColorId || "blue"}
      >
        <OwnerSidebar site={site} storeName={storeName} className="z-40" />
        <SidebarInset className="relative z-0 min-h-0 overflow-hidden bg-background">
          <OwnerSiteHeader crumbs={crumbs} publishedLabel={publishedLabel} />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            {children}
          </div>
          <p className="shrink-0 border-t bg-background px-4 py-3 text-center text-xs text-muted-foreground print:hidden lg:px-6">
            © {new Date().getFullYear()} LUNAKERAS ERP - POS &amp; Back Office.
            Developed by{" "}
            <a
              href={LUNA_KERAS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 hover:text-foreground"
            >
              www.lunakeras.com
            </a>
          </p>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
