"use client"

import { useRef, useState, type PointerEvent } from "react"
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RotateCcwIcon,
} from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  clampOffset,
  fitZoom,
  labelCell,
  labelPages,
  labelsPerPage,
  mmToPx,
  nudgeOffset,
  pageSize,
  pxToMm,
  type LabelLayout,
} from "@/lib/label-layout"
import type { LabelContext, LabelData, LabelElement } from "@/lib/label-template"
import { LabelSticker } from "@/components/item-barcode-labels/label-sticker"
import { useElementWidth } from "@/components/item-barcode-labels/use-element-width"

type LabelPrintPreviewProps = {
  layout: LabelLayout
  elements: LabelElement[]
  labels: LabelData[]
  ctx: LabelContext
  onOffsetChange: (offset: Pick<LabelLayout, "offsetXMm" | "offsetYMm">) => void
}

const MAX_PREVIEW_HEIGHT_PX = 520

/**
 * Printed page at true mm scale. Dashed boxes = physical label slots (no offset);
 * the stickers are drawn with the print offset, so dragging shows where the
 * content will land on the paper.
 */
export function LabelPrintPreview({
  layout,
  elements,
  labels,
  ctx,
  onOffsetChange,
}: LabelPrintPreviewProps) {
  const [hostRef, hostWidth] = useElementWidth<HTMLDivElement>()
  const [step, setStep] = useState<0.5 | 1>(0.5)
  const [pageIdx, setPageIdx] = useState(0)
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null)

  const page = pageSize(layout)
  const pages = labelPages(layout, labels.length)
  const pageTotal = Math.max(1, pages.length)
  const current = Math.min(pageIdx, pageTotal - 1)
  const cells = pages[current] ?? []
  const zoom = Math.min(
    fitZoom(page.widthMm, Math.max(120, hostWidth - 24), 6),
    MAX_PREVIEW_HEIGHT_PX / mmToPx(page.heightMm),
  )
  const slots = Array.from({ length: labelsPerPage(layout) }, (_, i) =>
    labelCell({ ...layout, offsetXMm: 0, offsetYMm: 0 }, i),
  )

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { x: e.clientX, y: e.clientY, ox: layout.offsetXMm, oy: layout.offsetYMm }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = dragRef.current
    if (!d) return
    onOffsetChange({
      offsetXMm: clampOffset(d.ox + pxToMm(e.clientX - d.x, zoom)),
      offsetYMm: clampOffset(d.oy + pxToMm(e.clientY - d.y, zoom)),
    })
  }

  const nudge = (dx: number, dy: number) => onOffsetChange(nudgeOffset(layout, dx, dy))
  const fmt = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 })

  return (
    <div ref={hostRef} className="w-full min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          Kertas {fmt(page.widthMm)}×{fmt(page.heightMm)} mm · {labelsPerPage(layout)} label/halaman
        </span>
        {pageTotal > 1 ? (
          <span className="flex items-center gap-1">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Halaman sebelumnya"
              disabled={current === 0}
              onClick={() => setPageIdx(current - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <span className="tabular-nums">
              {current + 1}/{pageTotal}
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label="Halaman berikutnya"
              disabled={current >= pageTotal - 1}
              onClick={() => setPageIdx(current + 1)}
            >
              <ChevronRightIcon />
            </Button>
          </span>
        ) : null}
      </div>

      <div className="bg-muted/40 flex justify-center overflow-hidden rounded-md border p-3">
        <div
          data-testid="label-print-preview"
          className="relative cursor-grab bg-white shadow-sm ring-1 ring-black/15 active:cursor-grabbing"
          style={{
            width: mmToPx(page.widthMm, zoom),
            height: mmToPx(page.heightMm, zoom),
            touchAction: "none",
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={() => (dragRef.current = null)}
          onPointerCancel={() => (dragRef.current = null)}
        >
          <div
            className="absolute top-0 left-0 overflow-hidden"
            style={{
              width: `${page.widthMm}mm`,
              height: `${page.heightMm}mm`,
              transform: `scale(${zoom})`,
              transformOrigin: "0 0",
            }}
          >
            {slots.map((slot) => (
              <div
                key={`slot-${slot.index}`}
                className="absolute border border-dashed border-rose-400/80"
                style={{
                  left: `${slot.xMm}mm`,
                  top: `${slot.yMm}mm`,
                  width: `${layout.widthMm}mm`,
                  height: `${layout.heightMm}mm`,
                }}
              />
            ))}
            {cells.map((cell) => (
              <LabelSticker
                key={cell.index}
                widthMm={layout.widthMm}
                heightMm={layout.heightMm}
                elements={elements}
                data={labels[cell.index]!}
                ctx={ctx}
                style={{
                  position: "absolute",
                  left: `${cell.xMm}mm`,
                  top: `${cell.yMm}mm`,
                  background: "transparent",
                  outline: "0.2mm solid rgba(14,165,233,0.6)",
                }}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-3 gap-1" aria-label="Geser posisi cetak">
          <span />
          <Button type="button" size="icon" variant="outline" className="size-8" aria-label="Geser ke atas" onClick={() => nudge(0, -step)}>
            <ArrowUpIcon />
          </Button>
          <span />
          <Button type="button" size="icon" variant="outline" className="size-8" aria-label="Geser ke kiri" onClick={() => nudge(-step, 0)}>
            <ArrowLeftIcon />
          </Button>
          <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Reset posisi" onClick={() => onOffsetChange({ offsetXMm: 0, offsetYMm: 0 })}>
            <RotateCcwIcon />
          </Button>
          <Button type="button" size="icon" variant="outline" className="size-8" aria-label="Geser ke kanan" onClick={() => nudge(step, 0)}>
            <ArrowRightIcon />
          </Button>
          <span />
          <Button type="button" size="icon" variant="outline" className="size-8" aria-label="Geser ke bawah" onClick={() => nudge(0, step)}>
            <ArrowDownIcon />
          </Button>
          <span />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5 text-xs">
          <div className="flex items-center gap-1">
            <span className="text-muted-foreground">Langkah:</span>
            {([0.5, 1] as const).map((s) => (
              <Button
                key={s}
                type="button"
                size="sm"
                variant={step === s ? "secondary" : "ghost"}
                className="h-7 px-2 text-xs"
                aria-pressed={step === s}
                onClick={() => setStep(s)}
              >
                {fmt(s)} mm
              </Button>
            ))}
          </div>
          <p className="tabular-nums" data-testid="label-offset">
            Geser X {fmt(layout.offsetXMm)} mm · Y {fmt(layout.offsetYMm)} mm
          </p>
          <p className="text-muted-foreground text-[11px] leading-snug">
            Kotak merah putus-putus = posisi stiker di kertas. Seret pratinjau atau pakai panah
            agar isi pas; geseran ikut tercetak dan disimpan di perangkat ini.
          </p>
        </div>
      </div>
    </div>
  )
}
