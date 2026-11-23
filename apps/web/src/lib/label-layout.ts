/**
 * Pure layout math for barcode sticker printing (no DOM, no storage, no imports).
 * All lengths are millimetres unless the name says otherwise.
 *
 * Roll  : one row of labels per printed page; page height = margins + label + vertical gap.
 * Sheet : fixed paper (A4/F4/custom); as many rows as fit between the margins.
 * The print offset (dx/dy) shifts every label on every page, so the preview and the
 * printed output use the same positions.
 */

export const MM_TO_PX = 96 / 25.4

export type PaperMode = "roll" | "sheet"
export type SheetPreset = "a4" | "f4" | "custom"
export type LabelSizePreset = "33x15" | "33x19" | "40x30" | "50x25" | "70x30" | "custom"

export type LabelLayout = {
  preset: LabelSizePreset
  widthMm: number
  heightMm: number
  columns: number
  gapXMm: number
  gapYMm: number
  marginTopMm: number
  marginRightMm: number
  marginBottomMm: number
  marginLeftMm: number
  paperMode: PaperMode
  /** Roll width; 0 = auto (margins + columns + gaps). */
  rollWidthMm: number
  sheetPreset: SheetPreset
  sheetWidthMm: number
  sheetHeightMm: number
  offsetXMm: number
  offsetYMm: number
}

export const LABEL_SIZE_PRESETS: {
  value: LabelSizePreset
  labelId: string
  widthMm: number
  heightMm: number
}[] = [
  { value: "33x15", labelId: "33×15 mm (default)", widthMm: 33, heightMm: 15 },
  { value: "33x19", labelId: "33×19 mm", widthMm: 33, heightMm: 19 },
  { value: "40x30", labelId: "40×30 mm", widthMm: 40, heightMm: 30 },
  { value: "50x25", labelId: "50×25 mm", widthMm: 50, heightMm: 25 },
  { value: "70x30", labelId: "70×30 mm", widthMm: 70, heightMm: 30 },
  { value: "custom", labelId: "Kustom", widthMm: 33, heightMm: 15 },
]

export const SHEET_PRESETS: {
  value: SheetPreset
  labelId: string
  widthMm: number
  heightMm: number
}[] = [
  { value: "a4", labelId: "A4 (210×297 mm)", widthMm: 210, heightMm: 297 },
  { value: "f4", labelId: "F4 (215×330 mm)", widthMm: 215, heightMm: 330 },
  { value: "custom", labelId: "Kustom", widthMm: 210, heightMm: 297 },
]

/** Numeric limits per field; the UI and the normaliser share them. */
export const LAYOUT_LIMITS = {
  labelSize: { min: 5, max: 300 },
  columns: { min: 1, max: 10 },
  gap: { min: 0, max: 50 },
  margin: { min: 0, max: 50 },
  rollWidth: { min: 0, max: 300 },
  sheetSize: { min: 50, max: 600 },
  offset: { min: -20, max: 20 },
} as const

export const DEFAULT_LABEL_LAYOUT: LabelLayout = {
  preset: "33x15",
  widthMm: 33,
  heightMm: 15,
  columns: 1,
  gapXMm: 0,
  gapYMm: 0,
  marginTopMm: 0,
  marginRightMm: 0,
  marginBottomMm: 0,
  marginLeftMm: 0,
  paperMode: "roll",
  rollWidthMm: 0,
  sheetPreset: "a4",
  sheetWidthMm: 210,
  sheetHeightMm: 297,
  offsetXMm: 0,
  offsetYMm: 0,
}

export type NumberParse = { ok: true; value: number } | { ok: false; error: string }

/**
 * Validate free-typed numeric input (accepts "," as decimal separator).
 * Empty input is invalid so the field can be cleared while typing without
 * silently snapping back to a hardcoded value.
 */
export function parseNumberInput(
  raw: string,
  opts: { min: number; max: number; integer?: boolean },
): NumberParse {
  const text = raw.trim().replace(",", ".")
  const range = `${opts.min}–${opts.max}`
  if (!text) return { ok: false, error: `Isi angka ${range}` }
  if (!/^-?\d*(\.\d*)?$/.test(text) || text === "-" || text === ".") {
    return { ok: false, error: "Bukan angka" }
  }
  const n = Number(text)
  if (!Number.isFinite(n)) return { ok: false, error: "Bukan angka" }
  if (opts.integer && !Number.isInteger(n)) return { ok: false, error: "Harus bilangan bulat" }
  if (n < opts.min || n > opts.max) return { ok: false, error: `Rentang ${range}` }
  return { ok: true, value: roundMm(n) }
}

export function roundMm(n: number): number {
  return Math.round(n * 100) / 100
}

function num(value: unknown, fallback: number, min: number, max: number, integer = false): number {
  const n = Number(value)
  if (value === null || value === "" || !Number.isFinite(n) || n < min || n > max) return fallback
  if (integer) return Number.isInteger(n) ? n : fallback
  return roundMm(n)
}

/** Coerce anything (old saved settings, partial patches) into a valid layout. */
export function normalizeLabelLayout(raw: unknown): LabelLayout {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_LABEL_LAYOUT
  const L = LAYOUT_LIMITS
  const preset = LABEL_SIZE_PRESETS.some((p) => p.value === src.preset)
    ? (src.preset as LabelSizePreset)
    : d.preset
  const presetMeta = LABEL_SIZE_PRESETS.find((p) => p.value === preset)!
  const sheetPreset = SHEET_PRESETS.some((p) => p.value === src.sheetPreset)
    ? (src.sheetPreset as SheetPreset)
    : d.sheetPreset
  const sheetMeta = SHEET_PRESETS.find((p) => p.value === sheetPreset)!
  return {
    preset,
    widthMm: num(src.widthMm, presetMeta.widthMm, L.labelSize.min, L.labelSize.max),
    heightMm: num(src.heightMm, presetMeta.heightMm, L.labelSize.min, L.labelSize.max),
    columns: num(src.columns, d.columns, L.columns.min, L.columns.max, true),
    gapXMm: num(src.gapXMm, d.gapXMm, L.gap.min, L.gap.max),
    gapYMm: num(src.gapYMm, d.gapYMm, L.gap.min, L.gap.max),
    marginTopMm: num(src.marginTopMm, d.marginTopMm, L.margin.min, L.margin.max),
    marginRightMm: num(src.marginRightMm, d.marginRightMm, L.margin.min, L.margin.max),
    marginBottomMm: num(src.marginBottomMm, d.marginBottomMm, L.margin.min, L.margin.max),
    marginLeftMm: num(src.marginLeftMm, d.marginLeftMm, L.margin.min, L.margin.max),
    paperMode: src.paperMode === "sheet" ? "sheet" : "roll",
    rollWidthMm: num(src.rollWidthMm, d.rollWidthMm, L.rollWidth.min, L.rollWidth.max),
    sheetPreset,
    sheetWidthMm:
      sheetPreset === "custom"
        ? num(src.sheetWidthMm, sheetMeta.widthMm, L.sheetSize.min, L.sheetSize.max)
        : sheetMeta.widthMm,
    sheetHeightMm:
      sheetPreset === "custom"
        ? num(src.sheetHeightMm, sheetMeta.heightMm, L.sheetSize.min, L.sheetSize.max)
        : sheetMeta.heightMm,
    offsetXMm: num(src.offsetXMm, d.offsetXMm, L.offset.min, L.offset.max),
    offsetYMm: num(src.offsetYMm, d.offsetYMm, L.offset.min, L.offset.max),
  }
}

/** Apply a label-size preset (shortcut that fills width/height). */
export function applyLabelPreset(layout: LabelLayout, preset: LabelSizePreset): LabelLayout {
  const meta = LABEL_SIZE_PRESETS.find((p) => p.value === preset)
  if (!meta || preset === "custom") return { ...layout, preset: "custom" }
  return { ...layout, preset, widthMm: meta.widthMm, heightMm: meta.heightMm }
}

export function applySheetPreset(layout: LabelLayout, sheetPreset: SheetPreset): LabelLayout {
  const meta = SHEET_PRESETS.find((p) => p.value === sheetPreset)
  if (!meta || sheetPreset === "custom") return { ...layout, sheetPreset: "custom" }
  return { ...layout, sheetPreset, sheetWidthMm: meta.widthMm, sheetHeightMm: meta.heightMm }
}

/** Width taken by the label columns plus side margins. */
export function contentWidthMm(layout: LabelLayout): number {
  const cols = Math.max(1, layout.columns)
  return roundMm(
    layout.marginLeftMm +
      cols * layout.widthMm +
      (cols - 1) * layout.gapXMm +
      layout.marginRightMm,
  )
}

export type PageSize = { widthMm: number; heightMm: number; rowsPerPage: number }

export function pageSize(layout: LabelLayout): PageSize {
  if (layout.paperMode === "roll") {
    return {
      widthMm: layout.rollWidthMm > 0 ? layout.rollWidthMm : contentWidthMm(layout),
      heightMm: roundMm(
        layout.marginTopMm + layout.heightMm + layout.gapYMm + layout.marginBottomMm,
      ),
      rowsPerPage: 1,
    }
  }
  const usableH = layout.sheetHeightMm - layout.marginTopMm - layout.marginBottomMm
  const rows = Math.floor((usableH + layout.gapYMm) / (layout.heightMm + layout.gapYMm) + 1e-9)
  return {
    widthMm: layout.sheetWidthMm,
    heightMm: layout.sheetHeightMm,
    rowsPerPage: Math.max(1, rows),
  }
}

export function labelsPerPage(layout: LabelLayout): number {
  return Math.max(1, layout.columns) * pageSize(layout).rowsPerPage
}

export function pageCount(layout: LabelLayout, totalLabels: number): number {
  if (totalLabels <= 0) return 0
  return Math.ceil(totalLabels / labelsPerPage(layout))
}

export type LabelCell = {
  index: number
  page: number
  row: number
  col: number
  /** Top-left inside the page, offset included. */
  xMm: number
  yMm: number
}

/** Position of the n-th physical label (0-based), print offset included. */
export function labelCell(layout: LabelLayout, index: number): LabelCell {
  const cols = Math.max(1, layout.columns)
  const perPage = labelsPerPage(layout)
  const page = Math.floor(index / perPage)
  const inPage = index % perPage
  const row = Math.floor(inPage / cols)
  const col = inPage % cols
  return {
    index,
    page,
    row,
    col,
    xMm: roundMm(layout.marginLeftMm + col * (layout.widthMm + layout.gapXMm) + layout.offsetXMm),
    yMm: roundMm(layout.marginTopMm + row * (layout.heightMm + layout.gapYMm) + layout.offsetYMm),
  }
}

/** Cells grouped per page. */
export function labelPages(layout: LabelLayout, totalLabels: number): LabelCell[][] {
  const pages: LabelCell[][] = []
  for (let i = 0; i < totalLabels; i += 1) {
    const cell = labelCell(layout, i)
    ;(pages[cell.page] ??= []).push(cell)
  }
  return pages
}

/** Total physical stickers = Σ max(0, floor(qty)). */
export function totalLabelCount(copies: readonly number[]): number {
  return copies.reduce((sum, c) => sum + Math.max(0, Math.floor(Number(c) || 0)), 0)
}

/** Non-blocking layout problems shown under the form. */
export function layoutWarnings(layout: LabelLayout): string[] {
  const out: string[] = []
  const page = pageSize(layout)
  if (contentWidthMm(layout) > page.widthMm + 0.01) {
    out.push(
      `Lebar ${layout.columns} kolom + jarak + margin (${contentWidthMm(layout)} mm) melebihi lebar kertas ${page.widthMm} mm.`,
    )
  }
  if (
    layout.paperMode === "sheet" &&
    layout.marginTopMm + layout.heightMm + layout.marginBottomMm > layout.sheetHeightMm
  ) {
    out.push("Tinggi label + margin melebihi tinggi kertas.")
  }
  return out
}

/** Clamp an offset (mm) to the allowed range, rounded to 0.1 mm. */
export function clampOffset(value: number): number {
  const { min, max } = LAYOUT_LIMITS.offset
  return Math.round(Math.min(max, Math.max(min, value)) * 10) / 10
}

export function nudgeOffset(
  layout: LabelLayout,
  dxMm: number,
  dyMm: number,
): Pick<LabelLayout, "offsetXMm" | "offsetYMm"> {
  return {
    offsetXMm: clampOffset(layout.offsetXMm + dxMm),
    offsetYMm: clampOffset(layout.offsetYMm + dyMm),
  }
}

export function mmToPx(mm: number, zoom = 1): number {
  return mm * MM_TO_PX * zoom
}

export function pxToMm(px: number, zoom = 1): number {
  return px / (MM_TO_PX * zoom)
}

/** Zoom that fits `mm` into `availablePx` (bounded). */
export function fitZoom(mm: number, availablePx: number, maxZoom = 8): number {
  if (mm <= 0 || availablePx <= 0) return 1
  return Math.max(0.1, Math.min(maxZoom, availablePx / mmToPx(mm)))
}

/** CSS for the print document: page = roll row or sheet, no browser margins. */
export function labelPrintCss(layout: LabelLayout): string {
  const page = pageSize(layout)
  return `
    @page { size: ${page.widthMm}mm ${page.heightMm}mm; margin: 0; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #fff !important;
      width: ${page.widthMm}mm;
    }
    [data-print-root] {
      width: ${page.widthMm}mm !important;
      margin: 0 !important;
      padding: 0 !important;
    }
  `
}
