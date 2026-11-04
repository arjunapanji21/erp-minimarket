import type { ReactNode } from "react"
import type { PublicSiteData } from "@/lib/public-site"
import { storefrontThemeStyle } from "@/lib/storefront-theme"
import { StorefrontFooter } from "./storefront-footer"
import { StorefrontHeader } from "./storefront-header"

export function storefrontCategories(site: PublicSiteData): string[] {
  return [
    ...new Set(
      site.products
        .map((p) => p.category?.trim())
        .filter((c): c is string => Boolean(c)),
    ),
  ].slice(0, 12)
}

/** Wrapper layout storefront (header + footer + accent tokens dari ERP theme). */
export function StorefrontShell({
  site,
  children,
}: {
  site: PublicSiteData
  children: ReactNode
}) {
  return (
    <div
      className="min-h-svh bg-[#f7f7f7] text-neutral-900 antialiased"
      style={storefrontThemeStyle(site)}
      data-theme-color={site.config.theme?.themeColorId || "blue"}
    >
      <StorefrontHeader site={site} categories={storefrontCategories(site)} />
      {children}
      <StorefrontFooter site={site} />
    </div>
  )
}
