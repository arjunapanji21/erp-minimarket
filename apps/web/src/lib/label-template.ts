/**
 * Label designer model: fields placed on a label canvas in millimetres.
 * Pure helpers (normalise, default layout, text resolution) plus small
 * per-device storage helpers for named templates.
 */
import { roundMm } from "./label-layout.ts"

export const LABEL_TEMPLATES_KEY = "starter.label-print.templates"
export const STANDARD_TEMPLATE_ID = "standard"

export type LabelFieldKind = "name" | "sku" | "barcode" | "price" | "store" | "date" | "text"
export type LabelAlign = "left" | "center" | "right"
/** Only Code 128 has an in-repo renderer (`code128-svg.ts`). */
export type LabelBarcodeType = "code128"

export type LabelElement = {
  id: string
  kind: LabelFieldKind
  xMm: number
  yMm: number
  wMm: number
  hMm: number
  fontPt: number
  bold: boolean
  align: LabelAlign
  /** Custom text (kind "text"). */
  text: string
  barcodeType: LabelBarcodeType
  /** Barcode: print the value below the bars. */
  showText: boolean
  /** Price: append "/unit". */
  showUnit: boolean
}

export type LabelTemplate = {
  id: string
  name: string
  /** Label size the template was designed for (informative). */
  widthMm: number
  heightMm: number
  elements: LabelElement[]
}

export const LABEL_FIELD_OPTIONS: { kind: LabelFieldKind; labelId: string }[] = [
  { kind: "name", labelId: "Nama barang" },
  { kind: "sku", labelId: "SKU" },
  { kind: "barcode", labelId: "Barcode" },
  { kind: "price", labelId: "Harga jual" },
  { kind: "store", labelId: "Nama toko" },
  { kind: "date", labelId: "Tanggal" },
  { kind: "text", labelId: "Teks bebas" },
]

export const ELEMENT_LIMITS = {
  pos: { min: -50, max: 300 },
  size: { min: 0.5, max: 300 },
  fontPt: { min: 3, max: 72 },
} as const

const KINDS = new Set<LabelFieldKind>(LABEL_FIELD_OPTIONS.map((o) => o.kind))

export function fieldLabel(kind: LabelFieldKind): string {
  return LABEL_FIELD_OPTIONS.find((o) => o.kind === kind)?.labelId ?? kind
}

let seq = 0
export function newElementId(): string {
  seq += 1
  return `el-${Date.now().toString(36)}-${seq}`
}

function clampNum(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return roundMm(Math.min(max, Math.max(min, n)))
}

export function createElement(
  kind: LabelFieldKind,
  label: { widthMm: number; heightMm: number },
  patch?: Partial<LabelElement>,
): LabelElement {
  const isBarcode = kind === "barcode"
  const w = Math.max(1, label.widthMm - 2)
  const h = isBarcode ? Math.min(8, Math.max(3, label.heightMm / 2)) : 3
  return {
    id: newElementId(),
    kind,
    xMm: 1,
    yMm: Math.max(0, Math.min(label.heightMm - h, 1)),
    wMm: roundMm(w),
    hMm: roundMm(h),
    fontPt: kind === "price" ? 8 : isBarcode ? 4.8 : 6,
    bold: kind === "name" || kind === "price",
    align: isBarcode ? "center" : "left",
    text: kind === "text" ? "Teks" : "",
    barcodeType: "code128",
    showText: true,
    showUnit: true,
    ...patch,
  }
}

export function normalizeElement(raw: unknown): LabelElement | null {
  if (!raw || typeof raw !== "object") return null
  const src = raw as Record<string, unknown>
  if (!KINDS.has(src.kind as LabelFieldKind)) return null
  const kind = src.kind as LabelFieldKind
  const base = createElement(kind, { widthMm: 33, heightMm: 15 })
  const { pos, size, fontPt } = ELEMENT_LIMITS
  return {
    id: typeof src.id === "string" && src.id ? src.id : base.id,
    kind,
    xMm: clampNum(src.xMm, base.xMm, pos.min, pos.max),
    yMm: clampNum(src.yMm, base.yMm, pos.min, pos.max),
    wMm: clampNum(src.wMm, base.wMm, size.min, size.max),
    hMm: clampNum(src.hMm, base.hMm, size.min, size.max),
    fontPt: clampNum(src.fontPt, base.fontPt, fontPt.min, fontPt.max),
    bold: typeof src.bold === "boolean" ? src.bold : base.bold,
    align: src.align === "center" || src.align === "right" ? src.align : "left",
    text: typeof src.text === "string" ? src.text.slice(0, 200) : base.text,
    barcodeType: "code128",
    showText: src.showText !== false,
    showUnit: src.showUnit !== false,
  }
}

export function normalizeTemplate(raw: unknown): LabelTemplate | null {
  if (!raw || typeof raw !== "object") return null
  const src = raw as Record<string, unknown>
  const id = typeof src.id === "string" ? src.id.trim() : ""
  if (!id || id === STANDARD_TEMPLATE_ID) return null
  const elements = Array.isArray(src.elements)
    ? src.elements.map(normalizeElement).filter((e): e is LabelElement => e !== null)
    : []
  return {
    id,
    name: (typeof src.name === "string" && src.name.trim()) || "Template",
    widthMm: clampNum(src.widthMm, 33, 5, 300),
    heightMm: clampNum(src.heightMm, 15, 5, 300),
    elements,
  }
}

/**
 * Built-in layout matching the previous fixed sticker: store (optional), name,
 * price/unit, barcode with its value underneath.
 */
export function standardElements(
  widthMm: number,
  heightMm: number,
  showStoreName: boolean,
): LabelElement[] {
  const small = heightMm <= 16
  const pad = 1
  const w = Math.max(1, widthMm - pad * 2)
  const out: LabelElement[] = []
  let y = 0.6
  const label = { widthMm, heightMm }
  if (showStoreName) {
    out.push(createElement("store", label, { id: "std-store", xMm: pad, yMm: y, wMm: w, hMm: 2, fontPt: 4.5, bold: true }))
    y += 2
  }
  const nameH = small ? 4.6 : 6
  out.push(createElement("name", label, { id: "std-name", xMm: pad, yMm: roundMm(y), wMm: w, hMm: nameH, fontPt: small ? 6 : 7.5, bold: true }))
  y += nameH
  const priceH = small ? 3.2 : 4
  out.push(createElement("price", label, { id: "std-price", xMm: pad, yMm: roundMm(y), wMm: w, hMm: priceH, fontPt: small ? 8 : 9.5, bold: true }))
  y += priceH
  const barH = Math.max(2, heightMm - y - 0.4)
  out.push(createElement("barcode", label, { id: "std-barcode", xMm: pad, yMm: roundMm(y), wMm: w, hMm: roundMm(barH), fontPt: 4.8, align: "center" }))
  return out
}

export function standardTemplate(
  widthMm: number,
  heightMm: number,
  showStoreName: boolean,
): LabelTemplate {
  return {
    id: STANDARD_TEMPLATE_ID,
    name: "Standar",
    widthMm,
    heightMm,
    elements: standardElements(widthMm, heightMm, showStoreName),
  }
}

/** Elements that actually print (store fields follow the "Nama toko" toggle). */
export function visibleElements(elements: LabelElement[], showStoreName: boolean): LabelElement[] {
  return showStoreName ? elements : elements.filter((e) => e.kind !== "store")
}

export type LabelData = {
  name: string
  sku: string
  barcode: string
  unit: string
  sellPrice: number
}

export type LabelContext = {
  storeName: string
  date: Date
  formatPrice: (amount: number) => string
}

export function formatLabelDate(date: Date): string {
  const dd = String(date.getDate()).padStart(2, "0")
  const mm = String(date.getMonth() + 1).padStart(2, "0")
  return `${dd}/${mm}/${date.getFullYear()}`
}

/** Text shown for an element (barcode → its value). */
export function resolveElementText(el: LabelElement, data: LabelData, ctx: LabelContext): string {
  switch (el.kind) {
    case "name":
      return data.name
    case "sku":
      return data.sku
    case "barcode":
      return data.barcode
    case "price":
      return `${ctx.formatPrice(data.sellPrice)}${el.showUnit && data.unit ? `/${data.unit}` : ""}`
    case "store":
      return ctx.storeName
    case "date":
      return formatLabelDate(ctx.date)
    case "text":
      return el.text
  }
}

/** Keep an element inside the label after a drag/resize. */
export function clampElementToLabel(
  el: LabelElement,
  label: { widthMm: number; heightMm: number },
): LabelElement {
  const wMm = roundMm(Math.min(Math.max(ELEMENT_LIMITS.size.min, el.wMm), label.widthMm))
  const hMm = roundMm(Math.min(Math.max(ELEMENT_LIMITS.size.min, el.hMm), label.heightMm))
  const xMm = roundMm(Math.min(Math.max(0, el.xMm), label.widthMm - wMm))
  const yMm = roundMm(Math.min(Math.max(0, el.yMm), label.heightMm - hMm))
  return { ...el, xMm, yMm, wMm, hMm }
}

/** Snap to 0.5 mm grid. */
export function snapMm(value: number, step = 0.5): number {
  return roundMm(Math.round(value / step) * step)
}

// --- per-device storage -----------------------------------------------------

export function loadLabelTemplates(): LabelTemplate[] {
  try {
    const raw = localStorage.getItem(LABEL_TEMPLATES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeTemplate).filter((t): t is LabelTemplate => t !== null)
  } catch {
    return []
  }
}

export function saveLabelTemplates(templates: LabelTemplate[]): void {
  try {
    localStorage.setItem(LABEL_TEMPLATES_KEY, JSON.stringify(templates))
  } catch {
    // storage full / blocked: templates stay in memory for this session
  }
}

/** Insert or replace by id; returns the new list. */
export function upsertTemplate(list: LabelTemplate[], template: LabelTemplate): LabelTemplate[] {
  const idx = list.findIndex((t) => t.id === template.id)
  if (idx < 0) return [...list, template]
  return list.map((t, i) => (i === idx ? template : t))
}

export function newTemplateId(): string {
  return `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}
