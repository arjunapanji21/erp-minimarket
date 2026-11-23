import {
  priceForUnit,
  type InventoryItem,
} from "@/lib/inventory-store"
import {
  resolveInventoryForGrLine,
  type GoodsReceipt,
  type GrLine,
} from "@/lib/gr-store"
import { formatPriceId } from "@/lib/price-label-print"
import {
  DEFAULT_LABEL_LAYOUT,
  LABEL_SIZE_PRESETS,
  labelPrintCss,
  normalizeLabelLayout,
  totalLabelCount,
  type LabelLayout,
  type LabelSizePreset,
} from "@/lib/label-layout"
import { STANDARD_TEMPLATE_ID } from "@/lib/label-template"

export const LABEL_PRINT_SETTINGS_KEY = "starter.label-print.settings"

export type ItemBarcodeLabelPreset = LabelSizePreset

/** Per-device label print settings: layout (size, columns, paper, offset) + options. */
export type ItemBarcodeLabelSettings = LabelLayout & {
  showStoreName: boolean
  /** Active designer template id (`standard` = built-in layout). */
  templateId: string
}

export type ItemBarcodeLabelLine = {
  itemId: string
  name: string
  sku: string
  /** Nilai yang dicetak sebagai barcode (fallback SKU jika master kosong). */
  barcode: string
  unit: string
  sellPrice: number
  /** Jumlah salinan; 0 = skip. */
  copies: number
}

export { LABEL_SIZE_PRESETS }

export const DEFAULT_LABEL_PRINT_SETTINGS: ItemBarcodeLabelSettings = {
  ...DEFAULT_LABEL_LAYOUT,
  showStoreName: false,
  templateId: STANDARD_TEMPLATE_ID,
}

export function normalizeLabelPrintSettings(raw: unknown): ItemBarcodeLabelSettings {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  return {
    ...normalizeLabelLayout(src),
    showStoreName: Boolean(src.showStoreName),
    templateId:
      typeof src.templateId === "string" && src.templateId.trim()
        ? src.templateId.trim()
        : STANDARD_TEMPLATE_ID,
  }
}

export function loadLabelPrintSettings(): ItemBarcodeLabelSettings {
  try {
    const raw = localStorage.getItem(LABEL_PRINT_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_LABEL_PRINT_SETTINGS }
    return normalizeLabelPrintSettings(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_LABEL_PRINT_SETTINGS }
  }
}

export function saveLabelPrintSettings(settings: ItemBarcodeLabelSettings): void {
  try {
    localStorage.setItem(LABEL_PRINT_SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // storage blocked: settings stay in memory for this session
  }
}

/** Barcode untuk satuan baris: konversi → barcode dasar → SKU. */
export function barcodeForUnit(item: InventoryItem, unit: string): string {
  const needle = unit.trim().toLowerCase()
  const baseUnit = (item.unit ?? "").trim().toLowerCase()
  if (needle && needle !== baseUnit) {
    const found = (item.conversions ?? []).find(
      (c) => c.unit.trim().toLowerCase() === needle,
    )
    const convBarcode = found?.barcode?.trim()
    if (convBarcode) return convBarcode
  }
  const base = (item.barcode || "").trim()
  if (base) return base
  return (item.sku || "").trim()
}

export function sellPriceForGrLine(
  line: Pick<GrLine, "sellPrice" | "unit">,
  item: InventoryItem,
): number {
  const fromLine = Number(line.sellPrice)
  if (Number.isFinite(fromLine) && fromLine > 0) return fromLine
  return priceForUnit(item, line.unit)
}

export function buildLabelLineFromGrLine(
  line: GrLine,
  inventory: InventoryItem[],
): ItemBarcodeLabelLine | null {
  const qty = Number(line.receivedQty) || 0
  if (qty <= 0) return null
  const item = resolveInventoryForGrLine(line, inventory)
  if (!item) return null
  const barcode = barcodeForUnit(item, line.unit) || item.sku
  if (!barcode) return null
  return {
    itemId: item.id,
    name: (line.description || item.name).trim() || item.name,
    sku: (line.sku || item.sku).trim() || item.sku,
    barcode,
    unit: line.unit,
    sellPrice: sellPriceForGrLine(line, item),
    copies: Math.max(0, Math.floor(qty)),
  }
}

export function buildLabelLinesFromGr(
  receipt: Pick<GoodsReceipt, "lines">,
  inventory: InventoryItem[],
): ItemBarcodeLabelLine[] {
  const out: ItemBarcodeLabelLine[] = []
  for (const line of receipt.lines) {
    const built = buildLabelLineFromGrLine(line, inventory)
    if (built) out.push(built)
  }
  return out
}

export function buildLabelLineFromItem(
  item: InventoryItem,
  opts?: { unit?: string; copies?: number },
): ItemBarcodeLabelLine | null {
  const unit = (opts?.unit || item.unit || "pcs").trim() || "pcs"
  const barcode = barcodeForUnit(item, unit) || item.sku
  if (!barcode) return null
  const copies = Math.max(0, Math.floor(Number(opts?.copies) || 1))
  return {
    itemId: item.id,
    name: item.name,
    sku: item.sku,
    barcode,
    unit,
    sellPrice: priceForUnit(item, unit),
    copies,
  }
}

/** Perluas salinan → satu entri per stiker fisik (copies ≤ 0 dilewati). */
export function expandLabels(lines: ItemBarcodeLabelLine[]): ItemBarcodeLabelLine[] {
  const out: ItemBarcodeLabelLine[] = []
  for (const line of lines) {
    const n = Math.max(0, Math.floor(line.copies))
    for (let i = 0; i < n; i += 1) {
      out.push({ ...line, copies: 1 })
    }
  }
  return out
}

export function totalLabelCopies(lines: ItemBarcodeLabelLine[]): number {
  return totalLabelCount(lines.map((line) => line.copies))
}

export function formatLabelPrice(amount: number): string {
  return `Rp ${formatPriceId(amount)}`
}

/** CSS `@page` + body reset untuk roll/lembar stiker (override padding browser-print). */
export function itemBarcodeLabelExtraCss(settings: ItemBarcodeLabelSettings): string {
  return labelPrintCss(settings)
}
