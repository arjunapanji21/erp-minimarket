import type { CSSProperties } from "react"
import type { PublicSiteData, PublicSiteTheme } from "@/lib/public-site"

/** Default = preset ERP `blue` (bukan merah hardcode template). */
export const DEFAULT_STOREFRONT_THEME: PublicSiteTheme = {
  themeColorId: "blue",
  accentColor: "#0071df",
  accentColorDark: "#0053b3",
  accentForeground: "#fafafa",
  chromeDark: "#071727",
}

function isHexColor(value: string | undefined): value is string {
  return Boolean(value && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()))
}

export function resolveStorefrontTheme(
  site: PublicSiteData | { config?: { theme?: PublicSiteTheme } },
): PublicSiteTheme {
  const t = site.config?.theme
  if (!t) return DEFAULT_STOREFRONT_THEME
  const accent = isHexColor(t.accentColor) ? t.accentColor.trim() : DEFAULT_STOREFRONT_THEME.accentColor
  const accentDark = isHexColor(t.accentColorDark)
    ? t.accentColorDark.trim()
    : DEFAULT_STOREFRONT_THEME.accentColorDark
  return {
    themeColorId: t.themeColorId || DEFAULT_STOREFRONT_THEME.themeColorId,
    accentColor: accent,
    accentColorDark: accentDark,
    accentForeground: isHexColor(t.accentForeground)
      ? t.accentForeground.trim()
      : DEFAULT_STOREFRONT_THEME.accentForeground,
    chromeDark: isHexColor(t.chromeDark)
      ? t.chromeDark.trim()
      : DEFAULT_STOREFRONT_THEME.chromeDark,
  }
}

/** CSS variables untuk template storefront. */
export function storefrontThemeStyle(site: PublicSiteData): CSSProperties {
  const theme = resolveStorefrontTheme(site)
  return {
    ["--store-accent"]: theme.accentColor,
    ["--store-accent-dark"]: theme.accentColorDark,
    ["--store-accent-fg"]: theme.accentForeground || "#fafafa",
    ["--store-chrome-dark"]: theme.chromeDark || theme.accentColorDark,
  } as CSSProperties
}

/**
 * Chrome dashboard owner — sama dengan ERP (`--root-background` = preset.root).
 * Juga selaraskan `--primary` agar badge/focus mengikuti tema toko.
 */
export function ownerShellThemeStyle(site: PublicSiteData): CSSProperties {
  const theme = resolveStorefrontTheme(site)
  return {
    ["--root-background"]: theme.accentColorDark,
    ["--primary"]: theme.accentColor,
    ["--primary-foreground"]: theme.accentForeground || "#fafafa",
    ["--ring"]: theme.accentColor,
    ["--sidebar-width"]: "calc(var(--spacing) * 60)",
    ["--header-height"]: "calc(var(--spacing) * 12)",
  } as CSSProperties
}
