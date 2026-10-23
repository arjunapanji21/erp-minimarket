"use client"

import { useEffect } from "react"
import { useTheme } from "@/providers/theme-provider"
import {
  applyThemeColor,
  getStoredThemeColorId,
  resolveThemeMode,
} from "@/lib/theme-color"

/** Keeps CSS theme tokens in sync with the theme provider (fixes light/dark chrome bugs). */
export function ThemeColorSync() {
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    if (!resolvedTheme) return
    applyThemeColor(getStoredThemeColorId(), resolveThemeMode(resolvedTheme))
  }, [resolvedTheme])

  return null
}
