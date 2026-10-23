import type { PrintJob } from "@starter/contracts"

/**
 * Layout struk/dokumen teks murni — port pola donor:
 * - gas-next-app `sale-receipt.ts` (thermal: 32/42 kolom, header tengah)
 * - erp-master `escp_dot_matrix_service.dart` (justify, margin karakter, [COPY])
 * Generik: bekerja dari PrintJob, bukan model transaksi solusi tertentu.
 */

export type MoneyFormatter = (value: number) => string

export const defaultMoney: MoneyFormatter = (value) =>
  `Rp ${Math.round(value).toLocaleString("id-ID")}`

export function widthCharsFor(paperWidthMm: 58 | 80): 32 | 42 {
  return paperWidthMm === 80 ? 42 : 32
}

export function sanitizePrintText(text: string): string {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/ /g, " ")
    .replace(/[^\x09\x0a\x20-\x7e]/g, "?")
}

export function centerLine(text: string, width: number): string {
  const t = String(text || "").slice(0, width)
  const pad = Math.max(0, Math.floor((width - t.length) / 2))
  return `${" ".repeat(pad)}${t}`
}

export function justifyLine(left: string, right: string, width: number): string {
  const l = String(left || "")
  const r = String(right || "")
  const gap = Math.max(1, width - l.length - r.length)
  return `${l}${" ".repeat(gap)}${r}`.slice(0, width)
}

export function wrapText(text: string, width: number): string[] {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (next.length <= width) {
      current = next
      continue
    }
    if (current) lines.push(current)
    if (word.length <= width) {
      current = word
    } else {
      for (let i = 0; i < word.length; i += width) lines.push(word.slice(i, i + width))
      current = ""
    }
  }
  if (current) lines.push(current)
  return lines
}

export interface ReceiptLayout {
  storeName: string
  headerLines: string[]
  body: string
  widthChars: number
}

export function buildReceiptLayout(
  job: PrintJob,
  options?: { widthChars?: number; formatMoney?: MoneyFormatter },
): ReceiptLayout {
  const fmt = options?.formatMoney ?? defaultMoney
  const width = options?.widthChars ?? widthCharsFor(job.paperWidthMm ?? 58)
  const sep = "-".repeat(width)
  const body: string[] = []

  body.push(sep)
  if (job.copyLabel) {
    body.push(centerLine(`[${job.copyLabel}]`, width))
  }
  for (const meta of job.metaLines ?? []) {
    body.push(justifyLine(meta.label, meta.value, width))
  }
  if (job.metaLines?.length) body.push(sep)

  for (const line of job.lines) {
    for (const nameLine of wrapText(line.name, width)) body.push(nameLine)
    const total = line.lineTotal ?? line.qty * line.unitPrice
    const unit = line.unitLabel ?? "pcs"
    const left = `${line.qty} ${unit} @ ${fmt(line.unitPrice)}`
    body.push(justifyLine(left, fmt(total), width))
    if (line.note) body.push(`  ${line.note}`.slice(0, width))
  }

  body.push(sep)
  body.push(justifyLine(job.totalLabel ?? "TOTAL", fmt(job.total), width))
  for (const payment of job.payments ?? []) {
    body.push(justifyLine(payment.method, fmt(payment.amount), width))
  }
  if (typeof job.change === "number") {
    body.push(justifyLine("Kembali", fmt(job.change), width))
  }
  if (job.footerLines?.length) {
    body.push(sep)
    for (const footer of job.footerLines) {
      for (const wrapped of wrapText(footer, width)) body.push(centerLine(wrapped, width))
    }
  }

  return {
    storeName: job.storeName,
    headerLines: job.headerLines ?? [],
    body: body.join("\n"),
    widthChars: width,
  }
}

/** Teks utuh (header + body) untuk jalur ESC/P dot matrix & fallback file. */
export function buildFullText(layout: ReceiptLayout): string {
  const header = [layout.storeName, ...layout.headerLines]
    .filter((line) => line.trim())
    .map((line) => centerLine(line, layout.widthChars))
  return [...header, layout.body].join("\n")
}
