"use client"

import { useEffect, useRef } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import type { InventoryItem } from "@/lib/inventory-store"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"

type GrProductPickerDialogProps = {
  open: boolean
  results: InventoryItem[]
  selectedIndex: number
  onSelectedIndexChange: (index: number) => void
  onPick: (item: InventoryItem) => void
  onClose: () => void
  queryHint?: string
}

export function GrProductPickerDialog({
  open,
  results,
  selectedIndex,
  onSelectedIndexChange,
  onPick,
  onClose,
  queryHint,
}: GrProductPickerDialogProps) {
  const tx = useTx()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const el = listRef.current?.querySelector(`[data-gr-pick="${selectedIndex}"]`)
    el?.scrollIntoView({ block: "nearest" })
  }, [open, selectedIndex])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        className="max-w-lg gap-0 p-0"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault()
            onSelectedIndexChange(Math.min(selectedIndex + 1, results.length - 1))
            return
          }
          if (e.key === "ArrowUp") {
            e.preventDefault()
            onSelectedIndexChange(Math.max(selectedIndex - 1, 0))
            return
          }
          if (e.key === "Enter") {
            e.preventDefault()
            const item = results[selectedIndex]
            if (item) onPick(item)
            return
          }
          if (e.key === "Escape") {
            e.preventDefault()
            onClose()
          }
        }}
      >
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle className="text-base">
            {tx("Select item", "Pilih item")}
            {queryHint ? (
              <span className="ml-2 font-normal text-muted-foreground">“{queryHint}”</span>
            ) : null}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            {tx("↑↓ navigate · Enter select · Esc close", "↑↓ pilih · Enter pakai · Esc tutup")}
          </p>
        </DialogHeader>
        <div ref={listRef} className="max-h-80 overflow-y-auto py-1">
          {results.map((item, index) => (
            <button
              key={item.id}
              type="button"
              data-gr-pick={index}
              className={cn(
                "flex w-full flex-col gap-0.5 px-4 py-2.5 text-left text-sm hover:bg-muted/60",
                index === selectedIndex && "bg-muted",
              )}
              onMouseEnter={() => onSelectedIndexChange(index)}
              onClick={() => onPick(item)}
            >
              <span className="font-medium">{item.name}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {item.sku}
                {item.barcode ? ` · ${item.barcode}` : ""}
                {item.unit ? ` · ${item.unit}` : ""}
              </span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
