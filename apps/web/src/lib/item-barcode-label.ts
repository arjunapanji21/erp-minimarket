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

export const LABEL_PRINT_SETTINGS_KEY = "starter.label-print.settings"

export type ItemBarcodeLabelPreset =
  | "33x15"
  | "33x19"
  | "40x30"
  | "70x30"
  | "custom"

export type ItemBarcodeLabelSettings = {
  preset: ItemBarcodeLabelPreset
  widthMm: number
  heightMm: number
  /** 1 = satu stiker per halaman; 2 = dua kolom (lebar × 2). */
  columns: 1 | 2
  showStoreName: boolean
  showBarcodeText: boolean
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

export const LABEL_SIZE_PRESETS: {
  value: ItemBarcodeLabelPreset
  labelId: string
  widthMm: number
  heightMm: number
}[] = [
  { value: "33x15", labelId: "33×15 mm (default)", widthMm: 33, heightMm: 15 },
  { value: "33x19", labelId: "33×19 mm", widthMm: 33, heightMm: 19 },
  { value: "40x30", labelId: "40×30 mm", widthMm: 40, heightMm: 30 },
  { value: "70x30", labelId: "70×30 mm", widthMm: 70, heightMm: 30 },
  { value: "custom", labelId: "Kustom", widthMm: 33, heightMm: 15 },
]

export const DEFAULT_LABEL_PRINT_SETTINGS: ItemBarcodeLabelSettings = {
  preset: "33x15",
  widthMm: 33,
  heightMm: 15,
  columns: 1,
  showStoreName: false,
  showBarcodeText: true,
}

function clampMm(value: unknown, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 10 || n > 108) return fallback
  return Math.round(n * 10) / 10
}

export function loadLabelPrintSettings(): ItemBarcodeLabelSettings {
  try {
    const raw = localStorage.getItem(LABEL_PRINT_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_LABEL_PRINT_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<ItemBarcodeLabelSettings>
    const preset = LABEL_SIZE_PRESETS.some((p) => p.value === parsed.preset)
      ? (parsed.preset as ItemBarcodeLabelPreset)
      : "33x15"
    const presetMeta = LABEL_SIZE_PRESETS.find((p) => p.value === preset)!
    const widthMm =
      preset === "custom"
        ? clampMm(parsed.widthMm, presetMeta.widthMm)
        : presetMeta.widthMm
    const heightMm =
      preset === "custom"
        ? clampMm(parsed.heightMm, presetMeta.heightMm)
        : presetMeta.heightMm
    return {
      preset,
      widthMm,
      heightMm,
      columns: parsed.columns === 2 ? 2 : 1,
      showStoreName: Boolean(parsed.showStoreName),
      showBarcodeText: parsed.showBarcodeText !== false,
    }
  } catch {
    return { ...DEFAULT_LABEL_PRINT_SETTINGS }
  }
}

export function saveLabelPrintSettings(settings: ItemBarcodeLabelSettings): void {
  localStorage.setItem(LABEL_PRINT_SETTINGS_KEY, JSON.stringify(settings))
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
  return lines.reduce((sum, line) => sum + Math.max(0, Math.floor(line.copies)), 0)
}

export function formatLabelPrice(amount: number): string {
  return `Rp ${formatPriceId(amount)}`
}

/** CSS `@page` + body reset untuk roll stiker (override padding browser-print). */
export function itemBarcodeLabelExtraCss(settings: ItemBarcodeLabelSettings): string {
  const pageW =
    settings.columns === 2 ? settings.widthMm * 2 : settings.widthMm
  const pageH = settings.heightMm
  return `
    @page { size: ${pageW}mm ${pageH}mm; margin: 0; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      width: ${pageW}mm;
    }
    [data-print-root] {
      width: ${pageW}mm !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    [data-print-root] table,
    [data-print-root] th,
    [data-print-root] td {
      border: none !important;
      padding: 0 !important;
      background: transparent !important;
    }
  `
}
