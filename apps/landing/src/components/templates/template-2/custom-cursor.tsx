"use client"

import { useEffect, useRef, useState } from "react"
import { useReducedMotion } from "./use-reduced-motion"

/**
 * Showreel hover cursor — Studioix `#agency-reel` pattern:
 * 150px amber circle + uppercase label, scale 0 → 1 on hover.
 * Desktop / fine pointer only; skipped for reduced-motion.
 */
export function CustomCursor({
  active,
  label = "Play",
}: {
  active: boolean
  label?: string
}) {
  const reduceMotion = useReducedMotion()
  const cursorRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    if (reduceMotion) {
      setEnabled(false)
      return
    }

    const mq = window.matchMedia(
      "(pointer: fine) and (hover: hover) and (min-width: 768px)",
    )
    const sync = () => setEnabled(mq.matches)
    sync()
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [reduceMotion])

  useEffect(() => {
    if (!enabled) return

    const onMove = (e: MouseEvent) => {
      const x = e.clientX
      const y = e.clientY
      const scale = active ? 1 : 0
      const transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`
      if (cursorRef.current) cursorRef.current.style.transform = transform
      if (labelRef.current) labelRef.current.style.transform = transform
    }

    window.addEventListener("mousemove", onMove, { passive: true })
    return () => window.removeEventListener("mousemove", onMove)
  }, [enabled, active])

  if (!enabled) return null

  return (
    <>
      <div
        ref={cursorRef}
        className="pointer-events-none fixed top-0 left-0 z-[2147483000] flex size-[150px] items-center justify-center rounded-full bg-[#FFAB10] transition-transform duration-200 ease-out"
        style={{ transform: "translate(-50%, -50%) scale(0)" }}
        aria-hidden
      />
      <div
        ref={labelRef}
        className="pointer-events-none fixed top-0 left-0 z-[2147483001] flex size-[150px] items-center justify-center font-[family-name:var(--font-t2-body)] text-xl font-medium text-black uppercase transition-transform duration-200 ease-out"
        style={{ transform: "translate(-50%, -50%) scale(0)" }}
        aria-hidden
      >
        {label}
      </div>
    </>
  )
}
