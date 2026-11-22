"use client"

import { useEffect, useState } from "react"
import { Loader2Icon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { formatMoney } from "@/lib/currency-settings"
import type { InventoryItem } from "@/lib/inventory-store"
import { StockOpnameNumpad } from "@/components/stock-opname/numpad"
import { cn } from "@/lib/utils"

type QuantityInputDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: InventoryItem | null
  unitLabel?: string
  /** Prefill when editing an existing counted line. */
  initialQuantity?: number | null
  onSubmit: (quantity: number, notes?: string) => void
  isLoading?: boolean
  showSystemQuantity?: boolean
}

export function StockOpnameQuantityDialog({
  open,
  onOpenChange,
  item,
  unitLabel,
  initialQuantity,
  onSubmit,
  isLoading,
  showSystemQuantity = false,
}: QuantityInputDialogProps) {
  const [quantity, setQuantity] = useState("")
  const [notes, setNotes] = useState("")
  const [showNumpad, setShowNumpad] = useState(true)

  useEffect(() => {
    if (!open) return
    setQuantity(
      initialQuantity != null && Number.isFinite(initialQuantity)
        ? String(initialQuantity)
        : "",
    )
    setNotes("")
    setShowNumpad(true)
  }, [open, initialQuantity, item?.id])

  const systemQuantity = item?.quantity ?? 0
  const parsed = quantity === "" ? NaN : Number(quantity)
  const variance = Number.isFinite(parsed) ? parsed - systemQuantity : 0
  const unit = unitLabel || item?.unit || "pcs"
  const unitCost = 0
  const invalid = quantity !== "" && (!Number.isFinite(parsed) || parsed < 0)

  function handleSubmit() {
    const qty = Number(quantity)
    if (quantity === "" || !Number.isFinite(qty) || qty < 0) return
    onSubmit(qty, notes.trim() || undefined)
  }

  function handleClose(next: boolean) {
    if (!next) {
      setQuantity("")
      setNotes("")
    }
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-h-[92vh] w-[calc(100%-1.5rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Input Jumlah Fisik</DialogTitle>
          <DialogDescription>
            Masukkan jumlah fisik yang dihitung untuk produk ini
          </DialogDescription>
        </DialogHeader>

        {item ? (
          <div className="space-y-4">
            <div className="rounded-lg bg-muted p-3">
              <p className="font-semibold">{item.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>SKU: {item.sku}</span>
                <Badge variant="secondary">{unit}</Badge>
              </div>
            </div>

            {showSystemQuantity ? (
              <div className="flex items-center justify-between rounded-lg bg-primary/10 p-3">
                <span className="text-sm">Stok Sistem</span>
                <span className="font-bold text-primary tabular-nums">{systemQuantity}</span>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label>Jumlah Fisik</Label>
              <div className="rounded-lg bg-muted py-4 text-center text-4xl font-bold tabular-nums">
                {quantity || "0"}
              </div>
            </div>

            {showSystemQuantity && quantity !== "" && Number.isFinite(parsed) ? (
              <div
                className={cn(
                  "flex items-center justify-between rounded-lg p-3",
                  variance > 0 && "bg-emerald-500/10",
                  variance < 0 && "bg-destructive/10",
                  variance === 0 && "bg-muted",
                )}
              >
                <span className="text-sm">Selisih</span>
                <span
                  className={cn(
                    "font-bold tabular-nums",
                    variance > 0 && "text-emerald-600 dark:text-emerald-400",
                    variance < 0 && "text-destructive",
                  )}
                >
                  {variance > 0 ? "+" : ""}
                  {variance}
                </span>
              </div>
            ) : null}

            {showNumpad ? (
              <StockOpnameNumpad
                value={quantity}
                onChange={setQuantity}
                maxLength={8}
                allowDecimal={false}
              />
            ) : (
              <Input
                type="number"
                inputMode="numeric"
                enterKeyHint="done"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="Masukkan jumlah"
                min={0}
                aria-invalid={invalid || undefined}
                className="h-12 text-base md:h-9"
                autoFocus
              />
            )}
            {invalid ? (
              <p role="alert" className="text-sm text-destructive">
                Jumlah fisik harus angka 0 atau lebih
              </p>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => setShowNumpad((v) => !v)}
            >
              {showNumpad ? "Gunakan Keyboard" : "Gunakan Numpad"}
            </Button>

            <div className="space-y-2">
              <Label>Catatan (Opsional)</Label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Mis: rusak, expired, salah lokasi"
              />
            </div>

            {unitCost > 0 && Number.isFinite(parsed) && variance !== 0 ? (
              <p className="text-center text-xs text-muted-foreground">
                Nilai selisih: {formatMoney(Math.abs(variance) * unitCost)}
              </p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" className="h-12 sm:h-9" onClick={() => handleClose(false)}>
            Batal
          </Button>
          <Button
            type="button"
            className="h-12 sm:h-9"
            onClick={handleSubmit}
            disabled={quantity === "" || invalid || isLoading}
          >
            {isLoading ? (
              <>
                <Loader2Icon className="size-4 animate-spin" />
                Menyimpan...
              </>
            ) : (
              "Simpan"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
