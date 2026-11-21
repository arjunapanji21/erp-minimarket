"use client"

import { useMemo, useState } from "react"
import { Loader2Icon, PackageIcon } from "lucide-react"
import { toast } from "sonner"
import { BarcodeScannerDialog } from "@/components/barcode-scanner-dialog"
import { StockOpnameItemRow } from "@/components/stock-opname/item-row"
import { stockOpnameRowGridClass } from "@/components/stock-opname/labels"
import { StockOpnameProductSearch } from "@/components/stock-opname/product-search"
import { StockOpnameQuantityDialog } from "@/components/stock-opname/quantity-input-dialog"
import { StockOpnameSessionSummary } from "@/components/stock-opname/session-summary"
import { useSessionUser } from "@/hooks/use-session-user"
import { canViewStockOpnameSystemQty } from "@/lib/access-control"
import { Button } from "@starter/ui/button"
import type { InventoryItem } from "@/lib/inventory-store"
import { findInCatalogByScanCode } from "@/lib/inventory-search-index"
import {
  STOCK_TAKING_UI_LINE_STEP,
  stockOpnameStatistics,
  type StockTakingLine,
  type StockTakingSession,
} from "@/lib/stock-taking-store"
import { useDeferredInventoryCatalogIndex } from "@/lib/store-snapshots"
import { Switch } from "@starter/ui/switch"
import { Label } from "@starter/ui/label"
import { cn } from "@/lib/utils"

type StockOpnameCountingPanelProps = {
  session: StockTakingSession
  /** @deprecated Phase 4: katalog via indeks bersama, bukan array penuh di page state. */
  inventory?: InventoryItem[]
  readOnly?: boolean
  /** Soft-claim held by another device — show banner; counting stays blocked upstream. */
  claimWarning?: string | null
  onTakeOverClaim?: () => void
  onCount: (item: InventoryItem, quantity: number, opts?: { accumulate?: boolean }) => void
  onUpdateLine: (lineId: string, quantity: number) => void
  onRemoveLine: (lineId: string) => void
}

export function StockOpnameCountingPanel({
  session,
  readOnly = false,
  claimWarning = null,
  onTakeOverClaim,
  onCount,
  onUpdateLine,
  onRemoveLine,
}: StockOpnameCountingPanelProps) {
  const sessionUser = useSessionUser()
  const canViewStock = canViewStockOpnameSystemQty(sessionUser.role)
  const { index: catalogIndex, ready: catalogReady } =
    useDeferredInventoryCatalogIndex()
  const [showScanner, setShowScanner] = useState(false)
  const [qtyOpen, setQtyOpen] = useState(false)
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null)
  const [editLine, setEditLine] = useState<StockTakingLine | null>(null)
  const [onlyVariances, setOnlyVariances] = useState(false)
  const [lineLimit, setLineLimit] = useState(STOCK_TAKING_UI_LINE_STEP)
  const [duplicateConfirm, setDuplicateConfirm] = useState<{
    item: InventoryItem
    existing: StockTakingLine
    pendingQty: number | null
  } | null>(null)

  const stats = useMemo(() => stockOpnameStatistics(session), [session])

  const visibleLines = useMemo(() => {
    return session.lines.filter((line) => {
      if (!canViewStock || !onlyVariances) return true
      if (line.countedQty === null) return false
      return line.countedQty !== line.systemQty
    })
  }, [session.lines, onlyVariances, canViewStock])

  const shownLines = useMemo(
    () => visibleLines.slice(0, lineLimit),
    [visibleLines, lineLimit],
  )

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
    const hit = findInCatalogByScanCode(catalogIndex, code)
    if (!hit || hit.item.status === "archived") {
      toast.error("Barcode tidak ditemukan", { description: code })
      return false
    }
    setShowScanner(false)
    handleSelectProduct(hit.item)
    return true
  }

  if (!catalogReady) {
    return (
      <div className="flex min-h-[20vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        Memuat katalog…
      </div>
    )
  }

  return (
    <div className="grid gap-4">
      {claimWarning ? (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium text-amber-900 dark:text-amber-200">{claimWarning}</p>
          {onTakeOverClaim ? (
            <Button type="button" size="sm" variant="outline" onClick={onTakeOverClaim}>
              Ambil alih klaim
            </Button>
          ) : null}
        </div>
      ) : session.claimedBy && !readOnly ? (
        <p className="text-xs text-muted-foreground">
          Klaim aktif: {session.claimedBy}
          {session.claimedByDeviceId ? ` · perangkat ${session.claimedByDeviceId.slice(0, 8)}` : ""}
        </p>
      ) : null}

      {!readOnly ? (
        <div className="sticky top-0 z-10 -mx-4 border-b bg-background/95 px-4 py-2 backdrop-blur sm:mx-0 sm:border-b-0 sm:px-0 supports-[backdrop-filter]:bg-background/80">
          <StockOpnameProductSearch
            catalogIndex={catalogIndex}
            catalogReady={catalogReady}
            onSelect={handleSelectProduct}
            onScanRequest={() => setShowScanner(true)}
            autoFocus
            showStockQty={canViewStock}
          />
        </div>
      ) : null}

      <StockOpnameSessionSummary statistics={stats} showVariance={canViewStock} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">
          Item dihitung ({session.lines.filter((l) => l.countedQty !== null).length})
        </p>
        {canViewStock && session.lines.length > 0 ? (
          <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground md:min-h-0">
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
        <div className="@container/lines">
        <div className="grid gap-2 @2xl/lines:gap-0 @2xl/lines:overflow-hidden @2xl/lines:rounded-lg @2xl/lines:border">
          <div
            className={cn(
              "hidden gap-3 border-b bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground @2xl/lines:grid",
              stockOpnameRowGridClass(canViewStock),
            )}
            aria-hidden
          >
            <span>Produk</span>
            {canViewStock ? <span className="text-right">Sistem</span> : null}
            <span className="text-right">Fisik</span>
            {canViewStock ? <span className="text-right">Selisih</span> : null}
            <span />
          </div>
          {shownLines.map((line) => (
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
          {visibleLines.length > shownLines.length ? (
            <Button
              type="button"
              variant="outline"
              className="mt-3 h-11 w-full md:h-9"
              onClick={() => setLineLimit((n) => n + STOCK_TAKING_UI_LINE_STEP)}
            >
              Muat lagi ({visibleLines.length - shownLines.length} tersisa)
            </Button>
          ) : null}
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

      {duplicateConfirm ? (
        <StockOpnameQuantityDialog
          open
          onOpenChange={(open) => {
            if (!open) setDuplicateConfirm(null)
          }}
          item={duplicateConfirm.item}
          unitLabel={duplicateConfirm.item.unit}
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
