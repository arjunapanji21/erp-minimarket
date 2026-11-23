"use client"

import { Fragment, type CSSProperties, type ReactNode } from "react"
import { code128Svg } from "@/lib/code128-svg"
import {
  resolveElementText,
  type LabelContext,
  type LabelData,
  type LabelElement,
} from "@/lib/label-template"

const PT_TO_MM = 25.4 / 72

/** Code 128 SVG stretched to fill its box (bars scale with the element size). */
function stretchedBarcodeSvg(value: string): string {
  const svg = code128Svg(value, { height: 40, moduleWidth: 1, includeText: false })
  if (!svg) return ""
  return svg.replace(
    /^<svg([^>]*?) width="[^"]*" height="[^"]*"/,
    '<svg$1 preserveAspectRatio="none" style="display:block;width:100%;height:100%"',
  )
}

function elementBoxStyle(el: LabelElement): CSSProperties {
  return {
    position: "absolute",
    left: `${el.xMm}mm`,
    top: `${el.yMm}mm`,
    width: `${el.wMm}mm`,
    height: `${el.hMm}mm`,
    overflow: "hidden",
    boxSizing: "border-box",
  }
}

function textStyle(el: LabelElement): CSSProperties {
  const wrap = el.kind === "name" || el.kind === "text"
  return {
    fontSize: `${el.fontPt}pt`,
    lineHeight: 1.15,
    fontWeight: el.bold ? 700 : 400,
    textAlign: el.align,
    whiteSpace: wrap ? "normal" : "nowrap",
    wordBreak: wrap ? "break-word" : undefined,
  }
}

export function LabelElementContent({
  el,
  data,
  ctx,
}: {
  el: LabelElement
  data: LabelData
  ctx: LabelContext
}) {
  const text = resolveElementText(el, data, ctx)
  if (el.kind !== "barcode") {
    return <div style={{ ...textStyle(el), width: "100%", height: "100%" }}>{text}</div>
  }
  const textH = el.showText ? el.fontPt * PT_TO_MM * 1.1 : 0
  const svg = stretchedBarcodeSvg(text)
  return (
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%" }}>
      <div
        style={{ flex: "1 1 auto", minHeight: 0 }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {el.showText ? (
        <div
          style={{
            height: `${textH}mm`,
            fontSize: `${el.fontPt}pt`,
            lineHeight: 1,
            textAlign: el.align,
            fontWeight: el.bold ? 700 : 400,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
            letterSpacing: "0.04em",
            whiteSpace: "nowrap",
          }}
        >
          {text}
        </div>
      ) : null}
    </div>
  )
}

type LabelStickerProps = {
  widthMm: number
  heightMm: number
  elements: LabelElement[]
  data: LabelData
  ctx: LabelContext
  style?: CSSProperties
  className?: string
  /** Optional per-element wrapper (designer selection handles). */
  renderElement?: (el: LabelElement, content: ReactNode, style: CSSProperties) => ReactNode
}

/** One sticker drawn in real millimetres; scale it with a CSS transform on screen. */
export function LabelSticker({
  widthMm,
  heightMm,
  elements,
  data,
  ctx,
  style,
  className,
  renderElement,
}: LabelStickerProps) {
  return (
    <div
      className={className}
      style={{
        position: "relative",
        width: `${widthMm}mm`,
        height: `${heightMm}mm`,
        overflow: "hidden",
        background: "#fff",
        color: "#000",
        fontFamily: "Arial, Helvetica, sans-serif",
        boxSizing: "border-box",
        ...style,
      }}
    >
      {elements.map((el) => {
        const content = <LabelElementContent el={el} data={data} ctx={ctx} />
        const box = elementBoxStyle(el)
        return renderElement ? (
          <Fragment key={el.id}>{renderElement(el, content, box)}</Fragment>
        ) : (
          <div key={el.id} style={box}>
            {content}
          </div>
        )
      })}
    </div>
  )
}
