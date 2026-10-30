"use client"

import { useCallback, useEffect, useState } from "react"
import { CheckIcon, DeleteIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { cn } from "@/lib/utils"

type NumpadProps = {
  value: string
  onChange: (value: string) => void
  onSubmit?: () => void
  maxLength?: number
  allowDecimal?: boolean
  className?: string
  submitLabel?: string
}

export function StockOpnameNumpad({
  value,
  onChange,
  onSubmit,
  maxLength = 10,
  allowDecimal = false,
  className,
  submitLabel = "Konfirmasi",
}: NumpadProps) {
  const [hasDecimal, setHasDecimal] = useState(value.includes("."))

  useEffect(() => {
    setHasDecimal(value.includes("."))
  }, [value])

  const handleNumber = useCallback(
    (num: string) => {
      if (value.length >= maxLength) return
      if (value === "0" && num !== "." && !allowDecimal) {
        onChange(num)
        return
      }
      onChange(value + num)
    },
    [value, onChange, maxLength, allowDecimal],
  )

  const handleDecimal = useCallback(() => {
    if (!allowDecimal || hasDecimal) return
    if (value === "") onChange("0.")
    else onChange(value + ".")
    setHasDecimal(true)
  }, [value, onChange, allowDecimal, hasDecimal])

  const handleDelete = useCallback(() => {
    if (value.length === 0) return
    if (value.charAt(value.length - 1) === ".") setHasDecimal(false)
    onChange(value.slice(0, -1))
  }, [value, onChange])

  const handleClear = useCallback(() => {
    onChange("")
    setHasDecimal(false)
  }, [onChange])

  const buttonClass =
    "h-12 text-lg font-semibold active:scale-95 transition-transform sm:h-14 sm:text-xl"

  return (
    <div className={cn("grid grid-cols-3 gap-2", className)}>
      {(["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const).map((num) => (
        <Button
          key={num}
          type="button"
          variant="outline"
          className={buttonClass}
          onClick={() => handleNumber(num)}
        >
          {num}
        </Button>
      ))}

      {allowDecimal ? (
        <Button
          type="button"
          variant="outline"
          className={buttonClass}
          onClick={handleDecimal}
          disabled={hasDecimal}
        >
          .
        </Button>
      ) : (
        <Button
          type="button"
          variant="ghost"
          className={cn(buttonClass, "text-muted-foreground")}
          onClick={handleClear}
        >
          C
        </Button>
      )}

      <Button
        type="button"
        variant="outline"
        className={buttonClass}
        onClick={() => handleNumber("0")}
      >
        0
      </Button>
      <Button type="button" variant="outline" className={buttonClass} onClick={handleDelete}>
        <DeleteIcon className="size-5" />
      </Button>

      {onSubmit ? (
        <Button
          type="button"
          className={cn(buttonClass, "col-span-3 bg-emerald-600 text-white hover:bg-emerald-600/90")}
          onClick={onSubmit}
          disabled={!value || value === "0."}
        >
          <CheckIcon className="size-5" />
          {submitLabel}
        </Button>
      ) : null}
    </div>
  )
}
