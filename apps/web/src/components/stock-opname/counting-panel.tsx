"use client"

import { useMemo, useState } from "react"
import { PackageIcon } from "lucide-react"
import { toast } from "sonner"
import { BarcodeScannerDialog } from "@/components/barcode-scanner-dialog"
import { StockOpnameItemRow } from "@/components/stock-opname/item-row"
import { StockOpnameProductSearch } from "@/components/stock-opname/product-search"
import { StockOpnameQuantityDialog } from "@/components/stock-opname/quantity-input-dialog"
import { StockOpnameSessionSummary } from "@/components/stock-opname/session-summary"
import { useSessionUser } from "@/hooks/use-session-user"
import { canViewStockOpnameSystemQty } from "@/lib/access-control"
import {
  findInventoryByScanCode,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  stockOpnameStatistics,
  type StockTakingLine,
  type StockTakingSession,
} from "@/lib/stock-taking-store"
import { Switch } from "@starter/ui/switch"
import { Label } from "@starter/ui/label"

type StockOpnameCountingPanelProps = {
  session: StockTakingSession
  inventory: InventoryItem[]
  readOnly?: boolean
  onCount: (item: InventoryItem, quantity: number, opts?: { accumulate?: boolean }) => void
  onUpdateLine: (lineId: string, quantity: number) => void
  onRemoveLine: (lineId: string) => void
}

export function StockOpnameCountingPanel({
  session,
  inventory,
  readOnly = false,
  onCount,
  onUpdateLine,
  onRemoveLine,
}: StockOpnameCountingPanelProps) {
  const sessionUser = useSessionUser()
  const canViewStock = canViewStockOpnameSystemQty(sessionUser.role)
  const [showScanner, setShowScanner] = useState(false)
  const [qtyOpen, setQtyOpen] = useState(false)
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null)
  const [editLine, setEditLine] = useState<StockTakingLine | null>(null)
  const [onlyVariances, setOnlyVariances] = useState(false)
  const [duplicateConfirm, setDuplicateConfirm] = useState<{
    item: InventoryItem
    existing: StockTakingLine
    pendingQty: number | null
  } | null>(null)

  const stats = useMemo(() => stockOpnameStatistics(session), [session])
  const itemById = useMemo(
    () => new Map(inventory.map((i) => [i.id, i])),
    [inventory],
  )

  const visibleLines = useMemo(() => {
    return session.lines.filter((line) => {
      // Filter "hanya selisih" hanya untuk yang boleh lihat saldo sistem.
      if (!canViewStock || !onlyVariances) return true
      if (line.countedQty === null) return false
      return line.countedQty !== line.systemQty
    })
  }, [session.lines, onlyVariances, canViewStock])

  function openQuantityFor(item: InventoryItem, existing?: StockTakingLine) {
    setSelectedItem(item)
    setEditLine(existing ?? null)
    setQtyOpen(true)
  }

  function handleSelectProduct(item: InventoryItem) {
    const existing = session.lines.find((l) => l.itemId === item.id)
    if (existing && existing.countedQty !== null) {
      setDuplicateConfirm({ item, existing, pendingQty: null })
      return
    }
    openQuantityFor(item, existing)
  }

  function handleQuantitySubmit(quantity: number) {
    if (!selectedItem) return
    if (editLine) {
      onUpdateLine(editLine.id, quantity)
      toast.success(`Qty fisik ${selectedItem.name} diperbarui`)
    } else {
      onCount(selectedItem, quantity)
      toast.success(`${selectedItem.name} dicatat`)
    }
    setQtyOpen(false)
    setSelectedItem(null)
    setEditLine(null)
  }

  function handleScan(code: string): boolean {
    const hit = findInventoryByScanCode(
      inventory.filter((i) => i.status !== "archived"),
      code,
    )
    if (!hit) {
      toast.error("Barcode tidak ditemukan", { description: code })
      return false
    }
    setShowScanner(false)
    handleSelectProduct(hit.item)
    return true
  }

  return (
    <div className="grid gap-4">
      {!readOnly ? (
        <StockOpnameProductSearch
          items={inventory}
          onSelect={handleSelectProduct}
          onScanRequest={() => setShowScanner(true)}
          autoFocus
          showStockQty={canViewStock}
        />
      ) : null}

      <StockOpnameSessionSummary statistics={stats} showVariance={canViewStock} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          Item dihitung ({session.lines.filter((l) => l.countedQty !== null).length})
        </p>
        {canViewStock && session.lines.length > 0 ? (
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch checked={onlyVariances} onCheckedChange={setOnlyVariances} />
            <Label className="text-xs font-normal">Hanya selisih</Label>
          </label>
        ) : null}
      </div>

      {session.lines.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center">
          <PackageIcon className="size-8 text-muted-foreground" />
          <p className="text-sm font-medium">Belum ada item dihitung</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Scan barcode atau cari produk, lalu masukkan qty fisik dengan numpad — sama seperti
            aplikasi Stock Opname (SO).
          </p>
        </div>
      ) : visibleLines.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
          Tidak ada baris selisih.
        </p>
      ) : (
        <div className="grid gap-3">
          {visibleLines.map((line) => (
            <StockOpnameItemRow
              key={line.id}
              line={line}
              isReadOnly={readOnly}
              showSystemQty={canViewStock}
              onUpdate={(qty) => {
                onUpdateLine(line.id, qty)
                toast.success("Qty fisik diperbarui")
              }}
              onDelete={() => {
                onRemoveLine(line.id)
                toast.success("Baris dihapus")
              }}
            />
          ))}
        </div>
      )}

      <BarcodeScannerDialog
        open={showScanner}
        onOpenChange={setShowScanner}
        onScan={handleScan}
      />

      <StockOpnameQuantityDialog
        open={qtyOpen}
        onOpenChange={(open) => {
          setQtyOpen(open)
          if (!open) {
            setSelectedItem(null)
            setEditLine(null)
          }
        }}
        item={selectedItem}
        unitLabel={selectedItem?.unit}
        initialQuantity={editLine?.countedQty ?? null}
        onSubmit={handleQuantitySubmit}
        showSystemQuantity={canViewStock}
      />

      {/* Duplicate confirm — replace vs accumulate */}
      {duplicateConfirm ? (
        <StockOpnameQuantityDialog
          open
          onOpenChange={(open) => {
            if (!open) setDuplicateConfirm(null)
          }}
          item={duplicateConfirm.item}
          unitLabel={
            itemById.get(duplicateConfirm.item.id)?.unit ?? duplicateConfirm.item.unit
          }
          initialQuantity={duplicateConfirm.existing.countedQty}
          showSystemQuantity={canViewStock}
          onSubmit={(quantity) => {
            onCount(duplicateConfirm.item, quantity, { accumulate: false })
            toast.success(`Qty ${duplicateConfirm.item.name} diganti`)
            setDuplicateConfirm(null)
          }}
        />
      ) : null}
    </div>
  )
}
