"use client"

import { useState, type KeyboardEvent } from "react"
import { CheckIcon, Edit2Icon, Trash2Icon, XIcon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { formatMoney } from "@/lib/currency-settings"
import {
  lineVariance,
  lineVarianceValue,
  type StockTakingLine,
} from "@/lib/stock-taking-store"
import { stockOpnameRowGridClass, varianceLabel } from "@/components/stock-opname/labels"
import { cn } from "@/lib/utils"

function formatQuantity(qty: number | null | undefined): string {
  if (qty === null || qty === undefined) return "—"
  if (Number.isInteger(qty)) return String(qty)
  return qty.toFixed(2).replace(/\.?0+$/, "")
}

type StockOpnameItemRowProps = {
  line: StockTakingLine
  onUpdate?: (quantity: number) => void
  onDelete?: () => void
  isReadOnly?: boolean
  showSystemQty?: boolean
  className?: string
}

export function StockOpnameItemRow({
  line,
  onUpdate,
  onDelete,
  isReadOnly = false,
  showSystemQty = false,
  className,
}: StockOpnameItemRowProps) {
  const [isEditing, setIsEditing] = useState(false)
  const [editQuantity, setEditQuantity] = useState(
    line.countedQty === null ? "" : String(line.countedQty),
  )

  const counted = line.countedQty !== null
  const variance = counted ? lineVariance(line) : 0
  const varianceValue = counted ? lineVarianceValue(line) : 0

  const [editError, setEditError] = useState<string | null>(null)

  function handleSave() {
    // Number("") is 0 — an empty field must not silently record a zero count.
    const raw = editQuantity.trim()
    const qty = Number(raw)
    if (raw === "" || !Number.isFinite(qty) || qty < 0) {
      setEditError("Jumlah fisik harus angka 0 atau lebih")
      return
    }
    setEditError(null)
    onUpdate?.(qty)
    setIsEditing(false)
  }

  function handleCancel() {
    setEditQuantity(line.countedQty === null ? "" : String(line.countedQty))
    setEditError(null)
    setIsEditing(false)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault()
      handleSave()
    } else if (event.key === "Escape") {
      event.preventDefault()
      handleCancel()
    }
  }

  const cellBox = "rounded-md bg-muted/50 px-2 py-1.5 text-center @2xl/lines:bg-transparent @2xl/lines:p-0 @2xl/lines:text-right"
  const cellLabel = "text-[11px] text-muted-foreground @2xl/lines:sr-only"

  return (
    <div
      className={cn(
        "relative rounded-lg border p-3 @2xl/lines:grid @2xl/lines:items-center @2xl/lines:gap-3 @2xl/lines:rounded-none @2xl/lines:border-0 @2xl/lines:border-b @2xl/lines:last:border-b-0 @2xl/lines:px-3 @2xl/lines:py-2",
        stockOpnameRowGridClass(showSystemQty),
        isEditing && "bg-accent/50",
        className,
      )}
    >
      <div className={cn("min-w-0", !isReadOnly && "pr-24 @2xl/lines:pr-0")}>
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate font-medium">{line.name}</p>
          <Badge variant="secondary" className="shrink-0 text-xs">
            {line.unit}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">SKU: {line.sku}</p>
      </div>

      {isEditing ? (
        <div className={cn("mt-3 flex items-end gap-2 @2xl/lines:mt-0", showSystemQty ? "@2xl/lines:col-span-3" : "@2xl/lines:col-span-1")}>
          <div className="min-w-0 flex-1">
            <label htmlFor={`st-line-${line.id}`} className="text-xs text-muted-foreground @2xl/lines:sr-only">
              Qty fisik
            </label>
            <Input
              id={`st-line-${line.id}`}
              type="number"
              inputMode="numeric"
              enterKeyHint="done"
              value={editQuantity}
              onChange={(e) => {
                setEditQuantity(e.target.value)
                if (editError) setEditError(null)
              }}
              onKeyDown={handleKeyDown}
              min={0}
              step={1}
              aria-invalid={editError ? true : undefined}
              className="mt-1 h-12 text-base tabular-nums @2xl/lines:mt-0 @2xl/lines:h-9 @2xl/lines:text-right"
              autoFocus
            />
            {editError ? (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {editError}
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={cn("mt-3 grid gap-2 @2xl/lines:contents", showSystemQty ? "grid-cols-3" : "grid-cols-1")}>
          {showSystemQty ? (
            <div className={cellBox}>
              <p className={cellLabel}>Sistem</p>
              <p className="font-semibold tabular-nums @2xl/lines:font-normal @2xl/lines:text-muted-foreground">
                {formatQuantity(line.systemQty)}
              </p>
            </div>
          ) : null}
          <div className={cellBox}>
            <p className={cellLabel}>Fisik</p>
            <p className="font-semibold tabular-nums">{formatQuantity(line.countedQty)}</p>
          </div>
          {showSystemQty ? (
            <div
              className={cn(
                cellBox,
                counted && variance > 0 && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                counted && variance < 0 && "bg-destructive/10 text-destructive",
                (!counted || variance === 0) && "text-muted-foreground",
                "@2xl/lines:bg-transparent",
              )}
            >
              <p className={cn(cellLabel, "text-current opacity-75")}>Selisih</p>
              <p className="font-semibold tabular-nums">
                {counted ? `${variance > 0 ? "+" : variance < 0 ? "−" : ""}${formatQuantity(Math.abs(variance))}` : "—"}
                {counted ? <span className="ml-1 text-[11px] font-medium">{varianceLabel(variance)}</span> : null}
              </p>
              {counted && variance !== 0 && line.unitCost > 0 ? (
                <p className="text-[11px] tabular-nums">
                  {variance > 0 ? "+" : "−"}
                  {formatMoney(Math.abs(varianceValue))}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {!isReadOnly ? (
        <div className="absolute top-2 right-2 flex items-center gap-1 @2xl/lines:static @2xl/lines:justify-end">
          {isEditing ? (
            <>
              <Button type="button" variant="ghost" size="icon" className="size-11 @2xl/lines:size-9" onClick={handleCancel} aria-label="Batal ubah">
                <XIcon className="size-4" />
              </Button>
              <Button type="button" size="icon" className="size-11 @2xl/lines:size-9" onClick={handleSave} aria-label="Simpan qty">
                <CheckIcon className="size-4" />
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 @2xl/lines:size-9"
                aria-label={`Ubah qty ${line.name}`}
                onClick={() => {
                  setEditQuantity(line.countedQty === null ? "" : String(line.countedQty))
                  setIsEditing(true)
                }}
              >
                <Edit2Icon className="size-4" />
              </Button>
              {onDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 text-destructive @2xl/lines:size-9"
                  aria-label={`Hapus ${line.name}`}
                  onClick={onDelete}
                >
                  <Trash2Icon className="size-4" />
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className="hidden @2xl/lines:block" />
      )}
    </div>
  )
}
