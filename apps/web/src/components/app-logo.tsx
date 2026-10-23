"use client"

import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"
import {
  BRANDING_SETTINGS_EVENT,
  DEFAULT_LOGO_SRC,
  getLogoSrc,
  loadBrandingSettings,
} from "@/lib/branding-settings"

type AppLogoProps = {
  className?: string
  alt?: string
  /** When true, fills a square container without extra padding. */
  decorative?: boolean
}

/** Brand logo that follows Settings branding (falls back to `/logo.png`). */
export function AppLogo({
  className,
  alt = "App logo",
  decorative = false,
}: AppLogoProps) {
  const [src, setSrc] = useState(DEFAULT_LOGO_SRC)

  useEffect(() => {
    const sync = () => setSrc(getLogoSrc(loadBrandingSettings()))
    sync()
    window.addEventListener(BRANDING_SETTINGS_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(BRANDING_SETTINGS_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  return (
    <img
      src={src}
      alt={decorative ? "" : alt}
      aria-hidden={decorative || undefined}
      className={cn("object-contain", className)}
      draggable={false}
    />
  )
}
