import * as React from "react"
import { cn } from "@/lib/utils"

type RowDetailButtonProps = Omit<React.ComponentProps<"button">, "type" | "onClick"> & {
  /** Opens the same detail/edit view as the row action menu. */
  onOpen: () => void
}

/**
 * Clickable name/code cell in a data table row. A real `<button>` (keyboard
 * focusable, link-like hover/focus underline) that does not bubble to the row,
 * so the selection checkbox and the action menu keep working independently.
 */
export function RowDetailButton({ onOpen, className, children, ...rest }: RowDetailButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      className={cn(
        "max-w-full min-w-0 cursor-pointer truncate rounded-sm text-left underline-offset-4 hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
    >
      {children}
    </button>
  )
}
