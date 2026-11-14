export const BRANDING_SETTINGS_KEY = "starter.branding"
export const BRANDING_SETTINGS_EVENT = "starter:branding-settings"

/** Public default logo / favicon path (no override). */
export const DEFAULT_LOGO_SRC = "/logo.png"

export type BrandingSettings = {
  /** Custom logo as a data URL; omit/null to use the default public asset. */
  logoDataUrl: string | null
}

export const DEFAULT_BRANDING_SETTINGS: BrandingSettings = {
  logoDataUrl: null,
}

function isDataUrl(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("data:image/")
}

export function loadBrandingSettings(): BrandingSettings {
  try {
    const raw = localStorage.getItem(BRANDING_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_BRANDING_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<BrandingSettings>
    return {
      logoDataUrl: isDataUrl(parsed.logoDataUrl) ? parsed.logoDataUrl : null,
    }
  } catch {
    return { ...DEFAULT_BRANDING_SETTINGS }
  }
}

export function saveBrandingSettings(settings: BrandingSettings) {
  const next: BrandingSettings = {
    logoDataUrl: isDataUrl(settings.logoDataUrl) ? settings.logoDataUrl : null,
  }
  localStorage.setItem(BRANDING_SETTINGS_KEY, JSON.stringify(next))
  applyBrandingFavicon(next)
  void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
    syncStorageKeyToNest(BRANDING_SETTINGS_KEY, next)
  })
  window.dispatchEvent(new Event(BRANDING_SETTINGS_EVENT))
  return next
}

export function clearBrandingLogo() {
  return saveBrandingSettings({ logoDataUrl: null })
}

/** Resolved src for in-app logos and favicon (custom data URL or default path). */
export function getLogoSrc(settings?: BrandingSettings): string {
  const branding = settings ?? loadBrandingSettings()
  return branding.logoDataUrl || DEFAULT_LOGO_SRC
}

/** Updates `link[rel="icon"]` to the current branding logo. */
export function applyBrandingFavicon(settings?: BrandingSettings) {
  if (typeof document === "undefined") return
  const href = getLogoSrc(settings)
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement("link")
    link.rel = "icon"
    document.head.appendChild(link)
  }
  link.type = href.startsWith("data:") ? "image/png" : "image/png"
  link.href = href
}

export function readLogoFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Pilih file gambar."))
      return
    }
    const maxBytes = 2 * 1024 * 1024
    if (file.size > maxBytes) {
      reject(new Error("Logo maksimal 2 MB."))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === "string" && result.startsWith("data:image/")) {
        resolve(result)
        return
      }
      reject(new Error("Gagal membaca file gambar."))
    }
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."))
    reader.readAsDataURL(file)
  })
}
