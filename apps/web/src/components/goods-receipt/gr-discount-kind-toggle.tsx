import { Button } from "@starter/ui/button"
import { GR_DISCOUNT_KINDS, type GrDiscountKind } from "@/lib/gr-discount"

/** % / Rp switch for a GR line or final discount. */
export function DiscountKindToggle({
  value,
  onChange,
  disabled,
}: {
  value: GrDiscountKind
  onChange: (kind: GrDiscountKind) => void
  disabled?: boolean
}) {
  return (
    <div className="inline-flex shrink-0 rounded-md border" role="group" aria-label="Jenis diskon">
      {GR_DISCOUNT_KINDS.map((k) => (
        <Button
          key={k.value}
          type="button"
          size="sm"
          variant={value === k.value ? "secondary" : "ghost"}
          className="h-8 rounded-none px-2 first:rounded-l-md last:rounded-r-md"
          aria-pressed={value === k.value}
          tabIndex={-1}
          disabled={disabled}
          onClick={() => onChange(k.value)}
        >
          {k.label}
        </Button>
      ))}
    </div>
  )
}
