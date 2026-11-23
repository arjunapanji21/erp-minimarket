"use client"

import { labelPages, pageSize } from "@/lib/label-layout"
import type { ItemBarcodeLabelLine, ItemBarcodeLabelSettings } from "@/lib/item-barcode-label"
import type { LabelContext, LabelElement } from "@/lib/label-template"
import { LabelSticker } from "@/components/item-barcode-labels/label-sticker"

type ItemBarcodeLabelPrintRootProps = {
  /** Sudah di-expand (satu entri = satu stiker). */
  labels: ItemBarcodeLabelLine[]
  settings: ItemBarcodeLabelSettings
  elements: LabelElement[]
  ctx: LabelContext
}

/**
 * Print document body: one block per printed page (roll row or sheet), each
 * sticker absolutely positioned at its grid cell + print offset.
 */
export function ItemBarcodeLabelPrintRoot({
  labels,
  settings,
  elements,
  ctx,
}: ItemBarcodeLabelPrintRootProps) {
  const page = pageSize(settings)
  const pages = labelPages(settings, labels.length)

  return (
    <div
      data-print-root
      data-item-barcode-label-root
      className="hidden"
      style={{ width: `${page.widthMm}mm` }}
    >
      <style>{`
        .ibl-page {
          position: relative;
          width: ${page.widthMm}mm;
          height: ${page.heightMm}mm;
          margin: 0;
          padding: 0;
          overflow: hidden;
          background: #fff;
          page-break-after: always;
          break-after: page;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        .ibl-page:last-child { page-break-after: auto; break-after: auto; }
      `}</style>
      {pages.map((cells, pageIdx) => (
        <div key={`page-${pageIdx}`} className="ibl-page">
          {cells.map((cell) => (
            <LabelSticker
              key={cell.index}
              widthMm={settings.widthMm}
              heightMm={settings.heightMm}
              elements={elements}
              data={labels[cell.index]!}
              ctx={ctx}
              style={{ position: "absolute", left: `${cell.xMm}mm`, top: `${cell.yMm}mm` }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}
