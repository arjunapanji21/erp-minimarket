"use client"

import { useEffect } from "react"
import {
  applyBrandingFavicon,
  BRANDING_SETTINGS_EVENT,
} from "@/lib/branding-settings"

/** Applies stored branding favicon on boot and when settings change. */
export function BrandingFaviconSync() {
  useEffect(() => {
    applyBrandingFavicon()
    const sync = () => applyBrandingFavicon()
    window.addEventListener(BRANDING_SETTINGS_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(BRANDING_SETTINGS_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  return null
}
