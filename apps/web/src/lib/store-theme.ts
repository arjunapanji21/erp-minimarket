/**
 * Warna tema toko (SoT = master). Disimpan sebagai koleksi `theme_settings` (key lokal
 * `starter.store-theme`) dan disinkronkan ke semua klien. `starter.theme-color` tetap
 * cache terapan per perangkat untuk skrip anti-FOUC; mode terang/gelap tetap lokal.
 */
export const STORE_THEME_KEY = "starter.store-theme"
export const STORE_THEME_EVENT = "starter:store-theme"

export function loadStoreThemeId(): string | null {
  try {
    const raw = localStorage.getItem(STORE_THEME_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { colorId?: unknown }
    return typeof parsed.colorId === "string" && parsed.colorId ? parsed.colorId : null
  } catch {
    return null
  }
}

/** Dipanggil dari master saat memilih warna: simpan + dorong ke Nest. */
export function saveStoreTheme(colorId: string): void {
  const next = { colorId }
  try {
    localStorage.setItem(STORE_THEME_KEY, JSON.stringify(next))
  } catch {
    return
  }
  void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
    syncStorageKeyToNest(STORE_THEME_KEY, next)
  })
}

/** Migrasi master: warna yang sudah dipilih di perangkat ini (sebelum sinkron ada) jadi warna toko. */
export function seedStoreThemeFromDevice(): void {
  try {
    if (loadStoreThemeId()) return
    const device = localStorage.getItem("starter.theme-color")
    if (device) localStorage.setItem(STORE_THEME_KEY, JSON.stringify({ colorId: device }))
  } catch {
    /* abaikan */
  }
}
