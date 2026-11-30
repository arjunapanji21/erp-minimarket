"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { GrProductPickerDialog } from "@/components/goods-receipt/gr-product-picker-dialog"
import { InventoryQuickAddDialog } from "@/components/inventory-quick-add-dialog"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { UnitCombobox } from "@/components/unit-combobox"
import { DiscountKindToggle } from "@/components/goods-receipt/gr-discount-kind-toggle"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import {
  GR_LINE_NAV_COLS,
  grCellSelector,
  type GrAddRowCol,
  type GrLineFormState,
  type GrLineNavCol,
} from "@/lib/gr-form-state"
import {
  findInventoryByScanCode,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  buildInventorySearchIndex,
  filterInventoryByQuery,
} from "@/lib/inventory-search-index"
import {
  canQuickAddInventoryItem,
  unauthorizedQuickAddMessage,
} from "@/lib/inventory-quick-add"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"

type ApplyTarget =
  | { kind: "row"; key: string }
  | { kind: "add" }

type GrLinesKeyboardTableProps = {
  lines: GrLineFormState[]
  inventoryItems: InventoryItem[]
  /** False while deferred catalog load is in flight — UI stays usable with empty search. */
  inventoryReady?: boolean
  isDirectReceipt: boolean
  readOnly?: boolean
  /** Net value per line (after line + final discount), same order as `lines`. */
  lineNets?: number[]
  onUpdateLine: (key: string, patch: Partial<Omit<GrLineFormState, "key">>) => void
  onApplyItem: (target: ApplyTarget, item: InventoryItem, unit?: string) => void
  onAddBlankLine?: () => void
  onRemoveLine?: (key: string) => void
}

function focusCell(row: number, col: GrLineNavCol | GrAddRowCol) {
  const el = document.querySelector(grCellSelector(row, col)) as HTMLElement | null
  if (!el) return
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus()
    el.select?.()
    return
  }
  const focusable =
    el.matches("button, [tabindex], input, textarea")
      ? el
      : (el.querySelector("button, input, [tabindex]") as HTMLElement | null)
  focusable?.focus()
}

function colIndex(col: GrLineNavCol): number {
  return GR_LINE_NAV_COLS.indexOf(col)
}

let grSearchItems: InventoryItem[] | null = null
let grSearchIndex: ReturnType<typeof buildInventorySearchIndex> | null = null

function searchInventory(
  items: InventoryItem[],
  query: string,
  mode: "sku" | "name",
): InventoryItem[] {
  const q = query.trim()
  if (!q) return []
  if (mode === "sku") {
    const scan = findInventoryByScanCode(items, q)
    if (scan) return [scan.item]
  }
  if (grSearchItems !== items || !grSearchIndex) {
    grSearchItems = items
    grSearchIndex = buildInventorySearchIndex(items)
  }
  const matched = filterInventoryByQuery(grSearchIndex, q)
  if (mode === "name") {
    const lower = q.toLowerCase()
    return matched.filter((item) => item.name.toLowerCase().includes(lower)).slice(0, 40)
  }
  return matched.slice(0, 40)
}

export function GrLinesKeyboardTable({
  lines,
  inventoryItems,
  inventoryReady = true,
  isDirectReceipt,
  readOnly = false,
  lineNets,
  onUpdateLine,
  onApplyItem,
  onAddBlankLine,
  onRemoveLine,
}: GrLinesKeyboardTableProps) {
  const tx = useTx()
  const addSkuRef = useRef<HTMLInputElement>(null)
  const [addSku, setAddSku] = useState("")
  const [addName, setAddName] = useState("")
  const [rowDrafts, setRowDrafts] = useState<
    Record<string, { sku: string; name: string }>
  >({})
  const catalogHint = inventoryReady
    ? null
    : tx("Loading catalog…", "Memuat katalog…")

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerResults, setPickerResults] = useState<InventoryItem[]>([])
  const [pickerIndex, setPickerIndex] = useState(0)
  const [pickerQuery, setPickerQuery] = useState("")
  const pickerTargetRef = useRef<ApplyTarget | null>(null)
  const pendingFocusQtyRef = useRef<number | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickAddQuery, setQuickAddQuery] = useState("")
  const [quickAddMode, setQuickAddMode] = useState<"sku" | "name" | "auto">(
    "auto",
  )
  const quickAddTargetRef = useRef<ApplyTarget | null>(null)

  const openQuickAdd = (
    query: string,
    mode: "sku" | "name" | "auto",
    target: ApplyTarget,
  ) => {
    if (!canQuickAddInventoryItem()) {
      toast.error(unauthorizedQuickAddMessage())
      return
    }
    quickAddTargetRef.current = target
    setQuickAddQuery(query)
    setQuickAddMode(mode)
    setQuickAddOpen(true)
  }

  // Fokus barcode baris tambah saat mount (pola erp-master).
  useEffect(() => {
    if (readOnly || !isDirectReceipt) return
    const t = window.setTimeout(() => addSkuRef.current?.focus(), 80)
    return () => window.clearTimeout(t)
  }, [readOnly, isDirectReceipt])

  // F2: fokus barcode baris tambah.
  useEffect(() => {
    if (readOnly || !isDirectReceipt) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault()
        addSkuRef.current?.focus()
        addSkuRef.current?.select()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [readOnly, isDirectReceipt])

  useEffect(() => {
    if (pendingFocusQtyRef.current == null) return
    const row = pendingFocusQtyRef.current
    pendingFocusQtyRef.current = null
    // Setelah pilih produk → fokus harga modal (lalu margin / jual / qty).
    requestAnimationFrame(() => focusCell(row, "unitCost"))
  }, [focusTick, lines])

  const getDraft = useCallback(
    (line: GrLineFormState) => {
      const draft = rowDrafts[line.key]
      return {
        sku: draft?.sku ?? line.sku ?? "",
        name: draft?.name ?? line.description ?? "",
      }
    },
    [rowDrafts],
  )

  const setDraft = (key: string, field: "sku" | "name", value: string) => {
    setRowDrafts((prev) => {
      const line = lines.find((l) => l.key === key)
      const base = prev[key] ?? {
        sku: line?.sku ?? "",
        name: line?.description ?? "",
      }
      return {
        ...prev,
        [key]: {
          sku: field === "sku" ? value : base.sku,
          name: field === "name" ? value : base.name,
        },
      }
    })
  }

  const resolveAndApply = (
    query: string,
    mode: "sku" | "name",
    target: ApplyTarget,
  ) => {
    const trimmed = query.trim()
    if (!trimmed) {
      toast.error(
        mode === "sku"
          ? tx("Enter SKU or barcode first", "Isi SKU atau barcode dulu")
          : tx("Enter product name first", "Isi nama produk dulu"),
      )
      return
    }
    if (!inventoryReady) {
      toast.message(tx("Loading catalog…", "Memuat katalog…"))
      return
    }
    const results = searchInventory(inventoryItems, trimmed, mode)
    if (results.length === 0) {
      toast.message(
        mode === "sku"
          ? tx("SKU / barcode not found", "SKU / barcode tidak ditemukan")
          : tx("Product name not found", "Nama produk tidak ditemukan"),
        {
          action: canQuickAddInventoryItem()
            ? {
                label: tx("Add new item", "Tambah barang baru"),
                onClick: () => openQuickAdd(trimmed, mode, target),
              }
            : undefined,
          description: canQuickAddInventoryItem()
            ? tx(
                "Create Item Master without leaving this form.",
                "Buat Master Item tanpa meninggalkan form ini.",
              )
            : unauthorizedQuickAddMessage(),
        },
      )
      if (canQuickAddInventoryItem()) {
        openQuickAdd(trimmed, mode, target)
      }
      return
    }
    if (results.length === 1) {
      applyPicked(results[0]!, target, mode === "sku" ? trimmed : undefined)
      return
    }
    pickerTargetRef.current = target
    setPickerQuery(trimmed)
    setPickerResults(results)
    setPickerIndex(0)
    setPickerOpen(true)
  }

  const applyPicked = (
    item: InventoryItem,
    target: ApplyTarget,
    scanCode?: string,
  ) => {
    const scan = scanCode
      ? findInventoryByScanCode(inventoryItems, scanCode)
      : null
    const unit = scan?.unit || item.unit
    if (target.kind === "add") {
      const existingIdx = lines.findIndex((l) => l.itemId === item.id)
      pendingFocusQtyRef.current = existingIdx >= 0 ? existingIdx : lines.length
      onApplyItem(target, item, unit)
      setAddSku("")
      setAddName("")
    } else {
      const rowIndex = lines.findIndex((l) => l.key === target.key)
      if (rowIndex >= 0) pendingFocusQtyRef.current = rowIndex
      onApplyItem(target, item, unit)
      setRowDrafts((prev) => {
        const next = { ...prev }
        delete next[target.key]
        return next
      })
    }
    setPickerOpen(false)
    pickerTargetRef.current = null
    setFocusTick((n) => n + 1)
  }

  const moveFocus = useCallback(
    (row: number, col: GrLineNavCol, dRow: number, dCol: number) => {
      let nextRow = row + dRow
      let nextColIdx = colIndex(col) + dCol
      if (nextColIdx < 0) {
        nextRow -= 1
        nextColIdx = GR_LINE_NAV_COLS.length - 1
      } else if (nextColIdx >= GR_LINE_NAV_COLS.length) {
        nextRow += 1
        nextColIdx = 0
      }
      // Lewati unit jika bukan direct / read-only.
      if (
        nextRow >= 0 &&
        nextRow < lines.length &&
        (!isDirectReceipt || readOnly) &&
        GR_LINE_NAV_COLS[nextColIdx] === "unit" &&
        dCol !== 0
      ) {
        moveFocus(nextRow, GR_LINE_NAV_COLS[nextColIdx]!, 0, dCol > 0 ? 1 : -1)
        return
      }
      if (nextRow < 0) return
      if (nextRow >= lines.length) {
        if (isDirectReceipt && !readOnly) {
          requestAnimationFrame(() => focusCell(lines.length, "add-sku"))
        }
        return
      }
      const nextCol = GR_LINE_NAV_COLS[nextColIdx]
      if (!nextCol) return
      requestAnimationFrame(() => focusCell(nextRow, nextCol))
    },
    [lines.length, isDirectReceipt, readOnly],
  )

  function onCellKeyDown(
    event: React.KeyboardEvent,
    row: number,
    col: GrLineNavCol,
  ) {
    if (readOnly) return
    if (event.nativeEvent.isComposing) return
    const key = event.key

    if (event.ctrlKey && key === "Enter") {
      event.preventDefault()
      if (isDirectReceipt) focusCell(lines.length, "add-sku")
      return
    }

    if (key === "Tab") {
      event.preventDefault()
      moveFocus(row, col, 0, event.shiftKey ? -1 : 1)
      return
    }

    if (key === "Enter" && !event.shiftKey) {
      if (col === "sku" || col === "name") {
        // Handled by field-specific handler (search).
        return
      }
      event.preventDefault()
      moveFocus(row, col, 0, 1)
      return
    }

    if (key === "Enter" && event.shiftKey) {
      event.preventDefault()
      moveFocus(row, col, 0, -1)
      return
    }

    if (key === "ArrowDown") {
      event.preventDefault()
      moveFocus(row, col, 1, 0)
      return
    }
    if (key === "ArrowUp") {
      event.preventDefault()
      moveFocus(row, col, -1, 0)
      return
    }
    if (key === "ArrowRight" && shouldMoveHorizontal(event)) {
      event.preventDefault()
      moveFocus(row, col, 0, 1)
      return
    }
    if (key === "ArrowLeft" && shouldMoveHorizontal(event)) {
      event.preventDefault()
      moveFocus(row, col, 0, -1)
    }
  }

  const colCount =
    (isDirectReceipt ? 10 : 12) + (!readOnly && isDirectReceipt ? 1 : 0)

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">
        {tx(
          "Tips: F2 barcode · ↑↓←→ / Tab cells · Enter search or next · Ctrl+Enter add row · Alt+S save",
          "Tips: F2 barcode · ↑↓←→ / Tab antar sel · Enter cari / lanjut · Ctrl+Enter baris baru · Alt+S simpan",
        )}
      </p>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[1220px] border-collapse text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs tracking-wide text-muted-foreground uppercase">
              <th className="sticky left-0 z-10 w-10 bg-muted/40 px-2 py-2.5">#</th>
              <th className="sticky left-10 z-10 min-w-[9rem] bg-muted/40 px-2 py-2.5">
                {tx("SKU / Barcode", "SKU / Barcode")}
              </th>
              <th className="min-w-[12rem] px-2 py-2.5">{tx("Product name", "Nama produk")}</th>
              <th className="w-28 px-2 py-2.5">{tx("Unit", "Satuan")}</th>
              <th className="w-28 px-2 py-2.5 text-right">{tx("Cost", "Harga modal")}</th>
              <th className="w-24 px-2 py-2.5 text-right">{tx("Margin %", "Margin %")}</th>
              <th className="w-28 px-2 py-2.5 text-right">{tx("Sell price", "Harga jual")}</th>
              {!isDirectReceipt ? (
                <th className="w-24 px-2 py-2.5 text-right">{tx("Ordered", "Dipesan")}</th>
              ) : null}
              <th className="w-28 px-2 py-2.5 text-right">{tx("Received", "Diterima")}</th>
              {!isDirectReceipt ? (
                <th className="w-24 px-2 py-2.5 text-right">{tx("Remaining", "Sisa PO")}</th>
              ) : null}
              <th className="w-44 px-2 py-2.5 text-right">{tx("Discount", "Diskon")}</th>
              <th className="w-32 px-2 py-2.5 text-right">{tx("Net amount", "Jumlah")}</th>
              {!readOnly && isDirectReceipt ? <th className="w-12 px-2 py-2.5" /> : null}
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (readOnly || !isDirectReceipt) ? (
              <tr>
                <td colSpan={colCount} className="px-3 py-8 text-center text-muted-foreground">
                  {tx(
                    "No lines yet. Pick a PO to fill lines, or switch to direct receipt.",
                    "Belum ada baris. Pilih PO untuk mengisi, atau pakai penerimaan langsung.",
                  )}
                </td>
              </tr>
            ) : null}

            {lines.map((line, row) => {
              const draft = getDraft(line)
              const canEditProduct = isDirectReceipt && !readOnly
              return (
                <tr
                  key={line.key}
                  className={cn(
                    "border-b last:border-b-0",
                    row % 2 === 1 && "bg-muted/20",
                  )}
                >
                  <td className="sticky left-0 z-[1] bg-background px-2 py-1.5 tabular-nums text-muted-foreground">
                    {row + 1}
                  </td>
                  <td className="sticky left-10 z-[1] bg-background px-2 py-1.5">
                    {canEditProduct ? (
                      <Input
                        data-gr-cell={`${row}:sku`}
                        value={draft.sku}
                        className="h-8 font-mono text-xs"
                        placeholder={catalogHint ?? tx("SKU / barcode", "SKU / barcode")}
                        onChange={(e) => setDraft(line.key, "sku", e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
                            e.preventDefault()
                            resolveAndApply(draft.sku, "sku", {
                              kind: "row",
                              key: line.key,
                            })
                            return
                          }
                          onCellKeyDown(e, row, "sku")
                        }}
                      />
                    ) : (
                      <span className="font-mono text-xs text-muted-foreground">
                        {line.sku || "—"}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    {canEditProduct ? (
                      <Input
                        data-gr-cell={`${row}:name`}
                        value={draft.name}
                        className="h-8"
                        placeholder={catalogHint ?? tx("Product name", "Nama produk")}
                        onChange={(e) => setDraft(line.key, "name", e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
                            e.preventDefault()
                            resolveAndApply(draft.name, "name", {
                              kind: "row",
                              key: line.key,
                            })
                            return
                          }
                          onCellKeyDown(e, row, "name")
                        }}
                      />
                    ) : (
                      <Input
                        data-gr-cell={`${row}:name`}
                        value={line.description}
                        disabled={readOnly}
                        onChange={(e) =>
                          onUpdateLine(line.key, { description: e.target.value })
                        }
                        onKeyDown={(e) => onCellKeyDown(e, row, "name")}
                        className="h-8"
                      />
                    )}
                  </td>
                  <td className="px-2 py-1.5">
                    <div
                      data-gr-cell={`${row}:unit`}
                      onKeyDown={(e) => onCellKeyDown(e, row, "unit")}
                    >
                      {isDirectReceipt && !readOnly ? (
                        <UnitCombobox
                          value={line.unit}
                          onValueChange={(unit) => onUpdateLine(line.key, { unit })}
                          className="h-8"
                        />
                      ) : (
                        <span className="text-muted-foreground">{line.unit || "—"}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      data-gr-cell={`${row}:unitCost`}
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.unitCost}
                      disabled={readOnly}
                      placeholder="0"
                      onChange={(e) => onUpdateLine(line.key, { unitCost: e.target.value })}
                      onKeyDown={(e) => onCellKeyDown(e, row, "unitCost")}
                      className="h-8 text-right tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      data-gr-cell={`${row}:margin`}
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={line.marginPercent}
                      disabled={readOnly}
                      placeholder="0"
                      onChange={(e) =>
                        onUpdateLine(line.key, { marginPercent: e.target.value })
                      }
                      onKeyDown={(e) => onCellKeyDown(e, row, "margin")}
                      className="h-8 text-right tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      data-gr-cell={`${row}:sellPrice`}
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.sellPrice}
                      disabled={readOnly}
                      placeholder="0"
                      onChange={(e) => onUpdateLine(line.key, { sellPrice: e.target.value })}
                      onKeyDown={(e) => onCellKeyDown(e, row, "sellPrice")}
                      className="h-8 text-right tabular-nums"
                    />
                  </td>
                  {!isDirectReceipt ? (
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {line.orderedQty || "0"}
                    </td>
                  ) : null}
                  <td className="px-2 py-1.5">
                    <Input
                      data-gr-cell={`${row}:received`}
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.receivedQty}
                      disabled={readOnly}
                      onChange={(e) => {
                        const receivedQty = e.target.value
                        if (isDirectReceipt) {
                          onUpdateLine(line.key, {
                            receivedQty,
                            orderedQty: receivedQty,
                          })
                        } else {
                          onUpdateLine(line.key, { receivedQty })
                        }
                      }}
                      onKeyDown={(e) => onCellKeyDown(e, row, "received")}
                      className="h-8 text-right tabular-nums"
                    />
                  </td>
                  {!isDirectReceipt ? (
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {line.remainingHint}
                    </td>
                  ) : null}
                  <td className="px-2 py-1.5">
                    <div className="flex items-center justify-end gap-1">
                      <DiscountKindToggle
                        value={line.discountKind}
                        disabled={readOnly}
                        onChange={(discountKind) => onUpdateLine(line.key, { discountKind })}
                      />
                      <Input
                        data-gr-cell={`${row}:discount`}
                        type="number"
                        min={0}
                        max={line.discountKind === "percent" ? 100 : undefined}
                        step="any"
                        inputMode="decimal"
                        value={line.discountValue}
                        disabled={readOnly}
                        placeholder="0"
                        aria-label={tx("Line discount", "Diskon baris")}
                        onChange={(e) => onUpdateLine(line.key, { discountValue: e.target.value })}
                        onKeyDown={(e) => onCellKeyDown(e, row, "discount")}
                        className="h-8 w-24 text-right tabular-nums"
                      />
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {formatMoney(lineNets?.[row] ?? 0, loadCurrencySettings())}
                  </td>
                  {!readOnly && isDirectReceipt && onRemoveLine ? (
                    <td className="px-1 py-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground"
                        onClick={() => onRemoveLine(line.key)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </td>
                  ) : null}
                </tr>
              )
            })}

            {/* Baris tambah selalu terlihat (pola erp-master). */}
            {!readOnly && isDirectReceipt ? (
              <tr className="border-t bg-muted/10">
                <td className="sticky left-0 z-[1] bg-muted/10 px-2 py-1.5 text-muted-foreground">
                  +
                </td>
                <td className="sticky left-10 z-[1] bg-muted/10 px-2 py-1.5">
                  <Input
                    ref={addSkuRef}
                    data-gr-cell={`${lines.length}:add-sku`}
                    value={addSku}
                    onChange={(e) => setAddSku(e.target.value)}
                    placeholder={
                      catalogHint ?? tx("SKU / barcode + Enter", "SKU / barcode + Enter")
                    }
                    className="h-8 font-mono text-xs"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        resolveAndApply(addSku, "sku", { kind: "add" })
                        return
                      }
                      if (e.key === "Tab" && !e.shiftKey) {
                        e.preventDefault()
                        focusCell(lines.length, "add-name")
                        return
                      }
                      if (e.key === "ArrowRight" && shouldMoveHorizontal(e)) {
                        e.preventDefault()
                        focusCell(lines.length, "add-name")
                        return
                      }
                      if (e.key === "ArrowUp" && lines.length > 0) {
                        e.preventDefault()
                        focusCell(lines.length - 1, "sku")
                      }
                    }}
                  />
                </td>
                <td className="px-2 py-1.5" colSpan={1}>
                  <div className="flex gap-2">
                    <Input
                      data-gr-cell={`${lines.length}:add-name`}
                      value={addName}
                      onChange={(e) => setAddName(e.target.value)}
                      placeholder={
                        catalogHint ?? tx("Product name + Enter", "Nama produk + Enter")
                      }
                      className="h-8"
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          resolveAndApply(addName, "name", { kind: "add" })
                          return
                        }
                        if (e.key === "Tab" && e.shiftKey) {
                          e.preventDefault()
                          focusCell(lines.length, "add-sku")
                          return
                        }
                        if (e.key === "ArrowLeft" && shouldMoveHorizontal(e)) {
                          e.preventDefault()
                          focusCell(lines.length, "add-sku")
                          return
                        }
                        if (e.key === "ArrowUp" && lines.length > 0) {
                          e.preventDefault()
                          focusCell(lines.length - 1, "name")
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      onClick={() =>
                        openQuickAdd(
                          addSku.trim() || addName.trim(),
                          addSku.trim() ? "sku" : addName.trim() ? "name" : "auto",
                          { kind: "add" },
                        )
                      }
                      title={tx("Add new item", "Tambah barang baru")}
                    >
                      <PlusIcon />
                      <span className="hidden sm:inline">
                        {tx("New item", "Barang baru")}
                      </span>
                    </Button>
                    {onAddBlankLine ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0"
                        onClick={onAddBlankLine}
                        title={tx("Add blank line", "Tambah baris kosong")}
                      >
                        <PlusIcon />
                      </Button>
                    ) : null}
                  </div>
                </td>
                <td colSpan={isDirectReceipt ? 8 : 10} className="px-2 py-1.5 text-xs text-muted-foreground">
                  {catalogHint ??
                    tx(
                      "Scan barcode or type name, then Enter — cost updates COGS, sell price updates Item Master / POS",
                      "Scan barcode atau ketik nama, lalu Enter — harga modal → COGS, harga jual → master item / POS",
                    )}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <GrProductPickerDialog
        open={pickerOpen}
        results={pickerResults}
        selectedIndex={pickerIndex}
        onSelectedIndexChange={setPickerIndex}
        queryHint={pickerQuery}
        onPick={(item) => {
          const target = pickerTargetRef.current
          if (!target) return
          applyPicked(item, target)
        }}
        onClose={() => {
          setPickerOpen(false)
          pickerTargetRef.current = null
          requestAnimationFrame(() => addSkuRef.current?.focus())
        }}
      />

      <InventoryQuickAddDialog
        open={quickAddOpen}
        onOpenChange={(open) => {
          setQuickAddOpen(open)
          if (!open) {
            quickAddTargetRef.current = null
            requestAnimationFrame(() => addSkuRef.current?.focus())
          }
        }}
        query={quickAddQuery}
        queryMode={quickAddMode}
        onCreated={(item) => {
          const target = quickAddTargetRef.current ?? { kind: "add" as const }
          applyPicked(item, target)
          quickAddTargetRef.current = null
        }}
        onUseExisting={(item) => {
          const target = quickAddTargetRef.current ?? { kind: "add" as const }
          applyPicked(item, target)
          quickAddTargetRef.current = null
        }}
      />
    </div>
  )
}

/** Move with ←→ only when caret is at edge (or non-text control). */
function shouldMoveHorizontal(event: React.KeyboardEvent): boolean {
  const target = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLElement
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
    return true
  }
  const value = target.value ?? ""
  const start = target.selectionStart ?? 0
  const end = target.selectionEnd ?? 0
  if (start !== end) return false
  if (event.key === "ArrowLeft") return start === 0
  if (event.key === "ArrowRight") return start === value.length
  return false
}
