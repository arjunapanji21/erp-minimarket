export const CURRENCY_SETTINGS_KEY = "starter.currency-settings"
export const CURRENCY_SETTINGS_EVENT = "starter:currency-settings"

export type CurrencyCode = "USD" | "IDR" | "EUR" | "GBP" | "SGD" | "JPY" | "AUD"

export type CurrencySettings = {
  /** ISO 4217 currency code. */
  code: CurrencyCode
  /** BCP 47 locale for formatting; derived from code when empty. */
  locale: string
}

export type CurrencyOption = {
  code: CurrencyCode
  label: string
  /** Default locale when the user does not pick one. */
  defaultLocale: string
  /** Typical cash denominations for quick-tender chips. */
  tenderDenoms: number[]
  /** Fraction digits for rounding / amount input (IDR/JPY = 0). */
  fractionDigits: number
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  {
    code: "USD",
    label: "US Dollar (USD)",
    defaultLocale: "en-US",
    tenderDenoms: [1, 5, 10, 20, 50, 100],
    fractionDigits: 2,
  },
  {
    code: "IDR",
    label: "Rupiah Indonesia (IDR)",
    defaultLocale: "id-ID",
    tenderDenoms: [1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000],
    fractionDigits: 0,
  },
  {
    code: "EUR",
    label: "Euro (EUR)",
    defaultLocale: "de-DE",
    tenderDenoms: [1, 5, 10, 20, 50, 100, 200],
    fractionDigits: 2,
  },
  {
    code: "GBP",
    label: "British Pound (GBP)",
    defaultLocale: "en-GB",
    tenderDenoms: [1, 5, 10, 20, 50],
    fractionDigits: 2,
  },
  {
    code: "SGD",
    label: "Singapore Dollar (SGD)",
    defaultLocale: "en-SG",
    tenderDenoms: [1, 5, 10, 20, 50, 100],
    fractionDigits: 2,
  },
  {
    code: "JPY",
    label: "Japanese Yen (JPY)",
    defaultLocale: "ja-JP",
    tenderDenoms: [100, 500, 1_000, 5_000, 10_000],
    fractionDigits: 0,
  },
  {
    code: "AUD",
    label: "Australian Dollar (AUD)",
    defaultLocale: "en-AU",
    tenderDenoms: [1, 5, 10, 20, 50, 100],
    fractionDigits: 2,
  },
]

const OPTION_BY_CODE = Object.fromEntries(
  CURRENCY_OPTIONS.map((option) => [option.code, option]),
) as Record<CurrencyCode, CurrencyOption>

/** Default toko ID: Rupiah bulat (tanpa sen). */
export const DEFAULT_CURRENCY_SETTINGS: CurrencySettings = {
  code: "IDR",
  locale: "id-ID",
}

const LOCALE_PRESETS = [
  { value: "en-US", label: "Inggris (Amerika Serikat)" },
  { value: "id-ID", label: "Indonesian (Indonesia)" },
  { value: "de-DE", label: "German (Germany)" },
  { value: "en-GB", label: "Inggris (Britania Raya)" },
  { value: "en-SG", label: "English (Singapore)" },
  { value: "ja-JP", label: "Jepang (Jepang)" },
  { value: "en-AU", label: "Inggris (Australia)" },
  { value: "fr-FR", label: "French (France)" },
] as const

export const CURRENCY_LOCALE_OPTIONS = LOCALE_PRESETS

function isCurrencyCode(value: unknown): value is CurrencyCode {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(OPTION_BY_CODE, value)
  )
}

export function getCurrencyOption(code: CurrencyCode): CurrencyOption {
  return OPTION_BY_CODE[code] ?? OPTION_BY_CODE.USD
}

export function defaultLocaleForCode(code: CurrencyCode): string {
  return getCurrencyOption(code).defaultLocale
}

export function loadCurrencySettings(): CurrencySettings {
  try {
    const raw = localStorage.getItem(CURRENCY_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_CURRENCY_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<CurrencySettings>
    const code = isCurrencyCode(parsed.code)
      ? parsed.code
      : DEFAULT_CURRENCY_SETTINGS.code
    const locale =
      typeof parsed.locale === "string" && parsed.locale.trim()
        ? parsed.locale.trim()
        : defaultLocaleForCode(code)
    return { code, locale }
  } catch {
    return { ...DEFAULT_CURRENCY_SETTINGS }
  }
}

export function saveCurrencySettings(settings: CurrencySettings) {
  const code = isCurrencyCode(settings.code)
    ? settings.code
    : DEFAULT_CURRENCY_SETTINGS.code
  const locale =
    settings.locale.trim() || defaultLocaleForCode(code)
  const next: CurrencySettings = { code, locale }
  localStorage.setItem(CURRENCY_SETTINGS_KEY, JSON.stringify(next))
  void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
    syncStorageKeyToNest(CURRENCY_SETTINGS_KEY, next)
  })
  window.dispatchEvent(new Event(CURRENCY_SETTINGS_EVENT))
  return next
}

export function formatMoney(
  value: number,
  settings: CurrencySettings = loadCurrencySettings(),
): string {
  const option = getCurrencyOption(settings.code)
  try {
    return new Intl.NumberFormat(settings.locale || option.defaultLocale, {
      style: "currency",
      currency: settings.code,
      minimumFractionDigits: option.fractionDigits,
      maximumFractionDigits: option.fractionDigits,
    }).format(value)
  } catch {
    return new Intl.NumberFormat(option.defaultLocale, {
      style: "currency",
      currency: settings.code,
      minimumFractionDigits: option.fractionDigits,
      maximumFractionDigits: option.fractionDigits,
    }).format(value)
  }
}

export function roundMoney(
  value: number,
  settings: CurrencySettings = loadCurrencySettings(),
): number {
  const digits = getCurrencyOption(settings.code).fractionDigits
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** Cash denominations used for POS quick-tender chips. */
export function tenderDenomsFor(
  settings: CurrencySettings = loadCurrencySettings(),
): number[] {
  return getCurrencyOption(settings.code).tenderDenoms
}
