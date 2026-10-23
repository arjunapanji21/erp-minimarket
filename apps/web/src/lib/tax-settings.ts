export const TAX_SETTINGS_KEY = "starter.tax-settings"
export const TAX_SETTINGS_EVENT = "starter:tax-settings"

export type TaxSettings = {
  enabled: boolean
  /** Percentage rate, e.g. 8 for 8%. */
  ratePercent: number
  /** Display label in cart summary, e.g. "Tax" or "VAT". */
  label: string
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  enabled: true,
  ratePercent: 8,
  label: "Tax",
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TAX_SETTINGS.ratePercent
  return Math.min(100, Math.max(0, value))
}

export function loadTaxSettings(): TaxSettings {
  try {
    const raw = localStorage.getItem(TAX_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_TAX_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<TaxSettings>
    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : DEFAULT_TAX_SETTINGS.enabled,
      ratePercent: clampRate(
        typeof parsed.ratePercent === "number"
          ? parsed.ratePercent
          : DEFAULT_TAX_SETTINGS.ratePercent,
      ),
      label:
        typeof parsed.label === "string" && parsed.label.trim()
          ? parsed.label.trim()
          : DEFAULT_TAX_SETTINGS.label,
    }
  } catch {
    return { ...DEFAULT_TAX_SETTINGS }
  }
}

export function saveTaxSettings(settings: TaxSettings) {
  const next: TaxSettings = {
    enabled: settings.enabled,
    ratePercent: clampRate(settings.ratePercent),
    label: settings.label.trim() || DEFAULT_TAX_SETTINGS.label,
  }
  localStorage.setItem(TAX_SETTINGS_KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(TAX_SETTINGS_EVENT))
  return next
}

export function computeTax(subtotal: number, settings: TaxSettings): number {
  if (!settings.enabled || subtotal <= 0) return 0
  return subtotal * (settings.ratePercent / 100)
}

export function formatTaxLineLabel(settings: TaxSettings): string {
  const name = settings.label.trim() || DEFAULT_TAX_SETTINGS.label
  const rate = Number.isInteger(settings.ratePercent)
    ? String(settings.ratePercent)
    : settings.ratePercent.toFixed(2).replace(/\.?0+$/, "")
  return `${name} (${rate}%)`
}
