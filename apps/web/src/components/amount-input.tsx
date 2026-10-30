"use client"

import * as React from "react"
import { Input } from "@starter/ui/input"
import {
  formatAmountInput,
  parseAmountInput,
  sanitizeAmountInput,
  type MoneyInputFormat,
} from "@/lib/money-input"
import {
  getCurrencyOption,
  loadCurrencySettings,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { cn } from "@/lib/utils"

function toFormat(settings?: CurrencySettings): MoneyInputFormat {
  const s = settings ?? loadCurrencySettings()
  const option = getCurrencyOption(s.code)
  return {
    locale: s.locale || option.defaultLocale,
    fractionDigits: option.fractionDigits,
  }
}

/** Tampilkan angka dengan pemisah ribuan locale (IDR: 120000 → "120.000"). */
export function formatNominalDisplay(
  value: number | null | undefined,
  settings?: CurrencySettings,
): string {
  if (value == null || !Number.isFinite(value)) return ""
  return formatAmountInput(value, toFormat(settings))
}

/**
 * Parse input berformat → number murni untuk disimpan (tanpa pemisah).
 * Kosong / invalid → NaN.
 */
export function parseNominalInput(
  display: string,
  settings?: CurrencySettings,
): number {
  return parseAmountInput(display, toFormat(settings))
}

/** Rapikan ketikan live (sisipkan pemisah ribuan). */
export function sanitizeNominalInput(
  raw: string,
  settings?: CurrencySettings,
): string {
  return sanitizeAmountInput(raw, toFormat(settings))
}

type AmountInputProps = Omit<
  React.ComponentProps<typeof Input>,
  "type" | "value" | "onChange" | "inputMode"
> & {
  /** String tampilan (boleh berisi pemisah ribuan). */
  value: string
  onValueChange: (display: string) => void
  /** Settings mata uang toko; default dari localStorage. */
  currencySettings?: CurrencySettings
  /** Dipanggil dengan angka ter-parse (null jika kosong). */
  onParsedChange?: (value: number | null) => void
}

/**
 * Input nominal: tampilan pakai thousand separator saat mengetik;
 * nilai bisnis = integer/float murni via `parseNominalInput` / `onParsedChange`.
 */
export function AmountInput({
  value,
  onValueChange,
  currencySettings,
  onParsedChange,
  className,
  ...rest
}: AmountInputProps) {
  const settings = currencySettings ?? loadCurrencySettings()
  const fmt = toFormat(settings)
  return (
    <Input
      {...rest}
      type="text"
      inputMode={fmt.fractionDigits > 0 ? "decimal" : "numeric"}
      autoComplete="off"
      className={cn("tabular-nums", className)}
      value={value}
      onChange={(event) => {
        const next = sanitizeAmountInput(event.target.value, fmt)
        onValueChange(next)
        if (onParsedChange) {
          if (!next.trim()) {
            onParsedChange(null)
            return
          }
          const n = parseAmountInput(next, fmt)
          onParsedChange(Number.isFinite(n) ? n : null)
        }
      }}
      onBlur={(event) => {
        // Normalisasi akhir blur (mis. "0120000" → "120.000").
        const n = parseAmountInput(value, fmt)
        if (Number.isFinite(n)) {
          const pretty = formatAmountInput(n, fmt)
          if (pretty !== value) onValueChange(pretty)
        }
        rest.onBlur?.(event)
      }}
    />
  )
}
