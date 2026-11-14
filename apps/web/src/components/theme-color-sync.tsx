"use client"

import { useEffect } from "react"
import { useTheme } from "@/providers/theme-provider"
import {
  applyThemeColor,
  getStoredThemeColorId,
  resolveThemeMode,
} from "@/lib/theme-color"
import { loadStoreThemeId, STORE_THEME_EVENT } from "@/lib/store-theme"
import { applyBrandingFavicon, BRANDING_SETTINGS_EVENT } from "@/lib/branding-settings"

/**
 * Menjaga token CSS tema selaras dengan theme provider, dan mengikuti warna/logo toko
 * dari master (koleksi `theme_settings` / `branding_settings`) saat tiba lewat sinkron.
 */
export function ThemeColorSync() {
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    if (!resolvedTheme) return
    const mode = resolveThemeMode(resolvedTheme)
    const apply = () => applyThemeColor(loadStoreThemeId() ?? getStoredThemeColorId(), mode)
    apply()
    const onBranding = () => applyBrandingFavicon()
    window.addEventListener(STORE_THEME_EVENT, apply)
    window.addEventListener(BRANDING_SETTINGS_EVENT, onBranding)
    return () => {
      window.removeEventListener(STORE_THEME_EVENT, apply)
      window.removeEventListener(BRANDING_SETTINGS_EVENT, onBranding)
    }
  }, [resolvedTheme])

  return null
}
