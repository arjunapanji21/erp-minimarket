"use client"

import { useState } from "react"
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

  const variance = line.countedQty === null ? 0 : lineVariance(line)
  const varianceValue = line.countedQty === null ? 0 : lineVarianceValue(line)

  function handleSave() {
    const qty = Number(editQuantity)
    if (!Number.isFinite(qty) || qty < 0) return
    onUpdate?.(qty)
    setIsEditing(false)
  }

  function handleCancel() {
    setEditQuantity(line.countedQty === null ? "" : String(line.countedQty))
    setIsEditing(false)
  }

  if (isEditing) {
    return (
      <div className={cn("rounded-lg border bg-accent/50 p-4", className)}>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 truncate font-medium">{line.name}</p>
            <div className="flex shrink-0 gap-1">
              <Button type="button" variant="ghost" size="icon" onClick={handleCancel}>
                <XIcon className="size-4" />
              </Button>
              <Button type="button" size="icon" onClick={handleSave}>
                <CheckIcon className="size-4" />
              </Button>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Qty Fisik</label>
            <Input
              type="number"
              value={editQuantity}
              onChange={(e) => setEditQuantity(e.target.value)}
              min={0}
              step={1}
              className="mt-1"
              autoFocus
            />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={cn("relative rounded-lg border p-4 transition-colors", className)}>
      {!isReadOnly ? (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10"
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
              className="size-10 text-destructive"
              onClick={onDelete}
            >
              <Trash2Icon className="size-4" />
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className={cn("flex items-start justify-between gap-3", !isReadOnly && "pr-16")}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate font-medium">{line.name}</p>
            <Badge variant="secondary" className="text-xs">
              {line.unit}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">SKU: {line.sku}</p>
        </div>
      </div>

      <div
        className={cn(
          "mt-3 grid gap-3 text-center",
          showSystemQty ? "grid-cols-3" : "grid-cols-1",
        )}
      >
        {showSystemQty ? (
          <div className="rounded bg-muted/50 p-2">
            <p className="text-xs text-muted-foreground">Sistem</p>
            <p className="font-semibold tabular-nums">{formatQuantity(line.systemQty)}</p>
          </div>
        ) : null}
        <div className="rounded bg-muted/50 p-2">
          <p className="text-xs text-muted-foreground">Fisik</p>
          <p className="font-semibold tabular-nums">{formatQuantity(line.countedQty)}</p>
        </div>
        {showSystemQty ? (
          <div
            className={cn(
              "rounded p-2",
              variance > 0 && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              variance < 0 && "bg-destructive/10 text-destructive",
              variance === 0 && "bg-muted text-muted-foreground",
            )}
          >
            <p className="text-xs opacity-75">Selisih</p>
            <p className="font-semibold tabular-nums">
              {line.countedQty === null
                ? "—"
                : `${variance > 0 ? "+" : ""}${formatQuantity(variance)}`}
            </p>
          </div>
        ) : null}
      </div>

      {showSystemQty && line.countedQty !== null && variance !== 0 && line.unitCost > 0 ? (
        <div className="mt-2 flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Nilai selisih:</span>
          <span
            className={cn(
              "font-medium tabular-nums",
              variance > 0 && "text-emerald-600 dark:text-emerald-400",
              variance < 0 && "text-destructive",
            )}
          >
            {variance > 0 ? "+" : "−"}
            {formatMoney(Math.abs(varianceValue))}
          </span>
        </div>
      ) : null}
    </div>
  )
}
