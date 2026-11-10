"use client"

import { code128Svg } from "@/lib/code128-svg"
import {
  formatLabelPrice,
  type ItemBarcodeLabelLine,
  type ItemBarcodeLabelSettings,
} from "@/lib/item-barcode-label"

type ItemBarcodeLabelPrintRootProps = {
  /** Sudah di-expand (satu entri = satu stiker). */
  labels: ItemBarcodeLabelLine[]
  settings: ItemBarcodeLabelSettings
  storeName?: string
}

function truncateName(name: string, maxChars: number): string {
  const raw = name.trim()
  if (raw.length <= maxChars) return raw
  return `${raw.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function nameMaxChars(settings: ItemBarcodeLabelSettings): number {
  if (settings.heightMm <= 16) return 28
  if (settings.widthMm >= 60) return 42
  return 34
}

export function ItemBarcodeLabelPrintRoot({
  labels,
  settings,
  storeName,
}: ItemBarcodeLabelPrintRootProps) {
  const cols = settings.columns
  const pageW = cols === 2 ? settings.widthMm * 2 : settings.widthMm
  const pageH = settings.heightMm
  const maxName = nameMaxChars(settings)
  const barHeight = settings.heightMm <= 16 ? 18 : 28
  const moduleWidth = settings.widthMm <= 35 ? 0.9 : 1.2

  return (
    <div
      data-print-root
      data-item-barcode-label-root
      className="hidden"
      style={{ width: `${pageW}mm` }}
    >
      <style>{`
        .ibl-page {
          width: ${pageW}mm;
          height: ${pageH}mm;
          margin: 0;
          padding: 0;
          page-break-after: always;
          break-after: page;
          box-sizing: border-box;
          display: flex;
          flex-direction: row;
          background: #fff;
          color: #000;
          overflow: hidden;
        }
        .ibl-page:last-child {
          page-break-after: auto;
          break-after: auto;
        }
        .ibl-sticker {
          width: ${settings.widthMm}mm;
          height: ${pageH}mm;
          box-sizing: border-box;
          padding: 0.6mm 1mm 0.4mm;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          overflow: hidden;
          font-family: Arial, Helvetica, sans-serif;
          color: #000;
          background: #fff;
        }
        .ibl-store {
          font-size: 1.6mm;
          line-height: 1.1;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ibl-name {
          font-size: ${settings.heightMm <= 16 ? "2.2mm" : "2.6mm"};
          line-height: 1.15;
          font-weight: 700;
          overflow: hidden;
          max-height: ${settings.heightMm <= 16 ? "4.6mm" : "6mm"};
        }
        .ibl-price {
          font-size: ${settings.heightMm <= 16 ? "2.8mm" : "3.4mm"};
          line-height: 1.1;
          font-weight: 800;
          letter-spacing: -0.02em;
        }
        .ibl-unit {
          font-size: 1.6mm;
          font-weight: 500;
          margin-left: 0.6mm;
        }
        .ibl-barcode {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: flex-end;
          min-height: 0;
          flex: 1 1 auto;
        }
        .ibl-barcode svg {
          width: 100%;
          max-height: ${barHeight}px;
          height: auto;
        }
        .ibl-barcode-text {
          font-size: 1.7mm;
          line-height: 1;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          letter-spacing: 0.04em;
          margin-top: 0.2mm;
        }
        @media print {
          .ibl-page { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>
      {chunk(labels, cols).map((row, pageIdx) => (
        <div key={`page-${pageIdx}`} className="ibl-page">
          {row.map((label, colIdx) => {
            const svg = code128Svg(label.barcode, {
              height: barHeight,
              moduleWidth,
              includeText: false,
            })
            return (
              <div
                key={`${label.itemId}-${label.barcode}-${pageIdx}-${colIdx}`}
                className="ibl-sticker"
              >
                {settings.showStoreName && storeName ? (
                  <div className="ibl-store">{storeName}</div>
                ) : null}
                <div className="ibl-name">{truncateName(label.name, maxName)}</div>
                <div className="ibl-price">
                  {formatLabelPrice(label.sellPrice)}
                  <span className="ibl-unit">/{label.unit}</span>
                </div>
                <div className="ibl-barcode">
                  {svg ? (
                    <span dangerouslySetInnerHTML={{ __html: svg }} />
                  ) : null}
                  {settings.showBarcodeText ? (
                    <div className="ibl-barcode-text">{label.barcode}</div>
                  ) : null}
                </div>
              </div>
            )
          })}
          {/* Isi kolom kosong agar lebar halaman tetap saat 2-up */}
          {cols === 2 && row.length === 1 ? (
            <div className="ibl-sticker" aria-hidden />
          ) : null}
        </div>
      ))}
    </div>
  )
}

function chunk<T>(items: T[], size: number): T[][] {
  if (size <= 1) return items.map((item) => [item])
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}
