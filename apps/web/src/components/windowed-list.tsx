"use client"

/**
 * Windowing DOM sederhana tanpa dependency virtualizer (perf Fase 3).
 * Cocok untuk daftar tinggi-tetap dengan baris berukuran relatif seragam.
 */
import { useMemo, useRef, useState, type ReactNode, type UIEvent } from "react"

type WindowedListProps<T> = {
  items: T[]
  estimateRowHeight?: number
  overscan?: number
  className?: string
  maxHeightClassName?: string
  getKey: (item: T, index: number) => string
  renderRow: (item: T, index: number) => ReactNode
  empty?: ReactNode
}

export function WindowedList<T>({
  items,
  estimateRowHeight = 56,
  overscan = 8,
  className,
  maxHeightClassName = "max-h-[28rem]",
  getKey,
  renderRow,
  empty,
}: WindowedListProps<T>) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(448)

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop)
    setViewport(event.currentTarget.clientHeight)
  }

  const { start, end, padTop, padBottom } = useMemo(() => {
    const row = Math.max(24, estimateRowHeight)
    const startIdx = Math.max(0, Math.floor(scrollTop / row) - overscan)
    const visible = Math.ceil(viewport / row) + overscan * 2
    const endIdx = Math.min(items.length, startIdx + visible)
    return {
      start: startIdx,
      end: endIdx,
      padTop: startIdx * row,
      padBottom: Math.max(0, (items.length - endIdx) * row),
    }
  }, [scrollTop, viewport, items.length, estimateRowHeight, overscan])

  if (items.length === 0) {
    return <>{empty ?? null}</>
  }

  const slice = items.slice(start, end)

  return (
    <div
      ref={scrollerRef}
      className={`${maxHeightClassName} overflow-auto ${className ?? ""}`.trim()}
      onScroll={onScroll}
    >
      <div style={{ height: padTop }} aria-hidden />
      {slice.map((item, i) => (
        <div key={getKey(item, start + i)}>{renderRow(item, start + i)}</div>
      ))}
      <div style={{ height: padBottom }} aria-hidden />
    </div>
  )
}
