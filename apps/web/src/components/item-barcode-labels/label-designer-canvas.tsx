"use client"

import { useRef, type KeyboardEvent, type PointerEvent } from "react"
import { fitZoom, mmToPx, pxToMm } from "@/lib/label-layout"
import {
  clampElementToLabel,
  fieldLabel,
  snapMm,
  type LabelContext,
  type LabelData,
  type LabelElement,
} from "@/lib/label-template"
import { LabelSticker } from "@/components/item-barcode-labels/label-sticker"
import { useElementWidth } from "@/components/item-barcode-labels/use-element-width"

type DragState = {
  id: string
  mode: "move" | "resize"
  startX: number
  startY: number
  origin: LabelElement
}

type LabelDesignerCanvasProps = {
  widthMm: number
  heightMm: number
  elements: LabelElement[]
  data: LabelData
  ctx: LabelContext
  selectedId: string | null
  onSelect: (id: string | null) => void
  onElementChange: (el: LabelElement) => void
  onElementDelete: (id: string) => void
}

/** Label canvas: drag to move, drag the corner to resize, arrows nudge 0.5 mm. */
export function LabelDesignerCanvas({
  widthMm,
  heightMm,
  elements,
  data,
  ctx,
  selectedId,
  onSelect,
  onElementChange,
  onElementDelete,
}: LabelDesignerCanvasProps) {
  const [hostRef, hostWidth] = useElementWidth<HTMLDivElement>()
  const dragRef = useRef<DragState | null>(null)
  const zoom = fitZoom(widthMm, Math.max(120, hostWidth - 16), 10)
  const label = { widthMm, heightMm }
  const pxW = mmToPx(widthMm, zoom)
  const pxH = mmToPx(heightMm, zoom)

  function startDrag(e: PointerEvent, el: LabelElement, mode: DragState["mode"]) {
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    onSelect(el.id)
    dragRef.current = { id: el.id, mode, startX: e.clientX, startY: e.clientY, origin: el }
  }

  function onMove(e: PointerEvent) {
    const drag = dragRef.current
    if (!drag) return
    const dx = pxToMm(e.clientX - drag.startX, zoom)
    const dy = pxToMm(e.clientY - drag.startY, zoom)
    const o = drag.origin
    const next =
      drag.mode === "move"
        ? { ...o, xMm: snapMm(o.xMm + dx), yMm: snapMm(o.yMm + dy) }
        : { ...o, wMm: snapMm(o.wMm + dx), hMm: snapMm(o.hMm + dy) }
    onElementChange(clampElementToLabel(next, label))
  }

  function endDrag() {
    dragRef.current = null
  }

  function onKeyDown(e: KeyboardEvent) {
    const el = elements.find((x) => x.id === selectedId)
    if (!el) return
    const step = e.shiftKey ? 1 : 0.5
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }
    const move = moves[e.key]
    if (move) {
      e.preventDefault()
      onElementChange(
        clampElementToLabel({ ...el, xMm: el.xMm + move[0], yMm: el.yMm + move[1] }, label),
      )
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault()
      onElementDelete(el.id)
    }
  }

  return (
    <div ref={hostRef} className="w-full min-w-0">
      <div
        className="bg-muted/40 flex justify-center overflow-hidden rounded-md border p-2"
        onPointerDown={() => onSelect(null)}
      >
        <div
          role="application"
          aria-label="Kanvas desain label"
          tabIndex={0}
          className="focus-visible:ring-ring relative shadow-sm outline-none focus-visible:ring-2"
          style={{ width: pxW, height: pxH, touchAction: "none" }}
          onKeyDown={onKeyDown}
          onPointerMove={onMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div style={{ transform: `scale(${zoom})`, transformOrigin: "0 0" }}>
            <LabelSticker
              widthMm={widthMm}
              heightMm={heightMm}
              elements={elements}
              data={data}
              ctx={ctx}
            />
          </div>
          {elements.map((el) => {
            const selected = el.id === selectedId
            return (
              <div
                key={el.id}
                title={fieldLabel(el.kind)}
                className={
                  selected
                    ? "absolute cursor-move outline-2 outline-sky-500 outline-solid"
                    : "absolute cursor-move outline-1 outline-sky-400/40 outline-dashed hover:outline-sky-500"
                }
                style={{
                  left: mmToPx(el.xMm, zoom),
                  top: mmToPx(el.yMm, zoom),
                  width: mmToPx(el.wMm, zoom),
                  height: mmToPx(el.hMm, zoom),
                }}
                onPointerDown={(e) => startDrag(e, el, "move")}
              >
                {selected ? (
                  <span
                    aria-label="Ubah ukuran"
                    className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize rounded-sm border border-white bg-sky-500"
                    onPointerDown={(e) => startDrag(e, el, "resize")}
                  />
                ) : null}
              </div>
            )
          })}
        </div>
      </div>
      <p className="text-muted-foreground mt-1 text-[11px]">
        Seret untuk memindah, tarik sudut biru untuk mengubah ukuran. Panah = geser 0,5 mm
        (Shift = 1 mm), Delete = hapus. Zoom {zoom.toFixed(1)}×.
      </p>
    </div>
  )
}
