"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { parseNumberInput } from "@/lib/label-layout"

type LabelNumberFieldProps = {
  label: string
  value: number
  min: number
  max: number
  integer?: boolean
  placeholder?: string
  suffix?: string
  onCommit: (value: number) => void
  /** Reports whether the typed text is currently invalid. */
  onValidityChange?: (invalid: boolean) => void
  className?: string
}

/**
 * Numeric input that keeps the typed text as a draft, so the user can clear it
 * and type freely. Only valid numbers are committed; invalid text shows an error.
 */
export function LabelNumberField({
  label,
  value,
  min,
  max,
  integer,
  placeholder,
  suffix,
  onCommit,
  onValidityChange,
  className,
}: LabelNumberFieldProps) {
  const id = useId()
  const [draft, setDraft] = useState(String(value))
  const [error, setError] = useState<string | null>(null)
  const [syncedValue, setSyncedValue] = useState(value)

  // External change (preset, nudge, drag): show the new value.
  if (syncedValue !== value) {
    setSyncedValue(value)
    const parsed = parseNumberInput(draft, { min, max, integer })
    if (!(parsed.ok && parsed.value === value)) {
      setDraft(String(value))
      setError(null)
    }
  }

  const invalid = error !== null
  const validityRef = useRef(onValidityChange)
  useEffect(() => {
    validityRef.current = onValidityChange
  }, [onValidityChange])
  useEffect(() => {
    validityRef.current?.(invalid)
  }, [invalid])
  // A field that unmounts while invalid must not keep blocking the parent.
  useEffect(() => () => validityRef.current?.(false), [])

  function onChange(text: string) {
    setDraft(text)
    const parsed = parseNumberInput(text, { min, max, integer })
    setError(parsed.ok ? null : parsed.error)
    if (parsed.ok && parsed.value !== value) onCommit(parsed.value)
  }

  return (
    <div className={className ?? "min-w-0 space-y-1"}>
      <Label htmlFor={id} className="text-xs">
        {label}
        {suffix ? <span className="text-muted-foreground font-normal"> ({suffix})</span> : null}
      </Label>
      <Input
        id={id}
        type="text"
        inputMode={integer ? "numeric" : "decimal"}
        className="h-8 tabular-nums"
        value={draft}
        placeholder={placeholder}
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => {
          if (!invalid) setDraft(String(value))
        }}
      />
      {error ? <p className="text-destructive text-[11px] leading-tight">{error}</p> : null}
    </div>
  )
}
