"use client"

import { useEffect, useRef, useState } from "react"
import { useReducedMotion } from "./use-reduced-motion"

/**
 * Site-wide primary glow cursor (Studioix pattern).
 * Two layers: soft blur halo + solid core; both ease toward the pointer.
 * Disabled for reduced-motion, coarse/touch pointers, and below md.
 */
export function CursorFollower() {
  const reduceMotion = useReducedMotion()
  const glowRef = useRef<HTMLDivElement>(null)
  const coreRef = useRef<HTMLDivElement>(null)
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

    const glow = glowRef.current
    const core = coreRef.current
    if (!glow || !core) return

    let targetX = window.innerWidth / 2
    let targetY = window.innerHeight / 2
    let x = targetX
    let y = targetY
    let raf = 0
    const ease = 0.14

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX
      targetY = e.clientY
    }

    const tick = () => {
      x += (targetX - x) * ease
      y += (targetY - y) * ease
      const left = `${x}px`
      const top = `${y}px`
      // Hide glow over showreel so the amber Play cursor owns the pointer.
      const reelHover = document.documentElement.dataset.t2ReelHover === "1"
      const opacity = reelHover ? "0" : "1"
      glow.style.left = left
      glow.style.top = top
      glow.style.opacity = opacity
      core.style.left = left
      core.style.top = top
      core.style.opacity = opacity
      raf = requestAnimationFrame(tick)
    }

    window.addEventListener("mousemove", onMove, { passive: true })
    raf = requestAnimationFrame(tick)

    return () => {
      window.removeEventListener("mousemove", onMove)
      cancelAnimationFrame(raf)
    }
  }, [enabled])

  if (!enabled) return null

  return (
    <div
      className="pointer-events-none relative z-[2147483000] hidden md:block"
      aria-hidden
    >
      {/* Soft halo */}
      <div
        ref={glowRef}
        className="pointer-events-none fixed top-0 left-0 flex size-5 aspect-square -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary blur-lg transition-opacity duration-150"
        style={{ left: 0, top: 0 }}
      />
      {/* Solid core */}
      <div
        ref={coreRef}
        className="pointer-events-none fixed top-0 left-0 size-3.5 aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary transition-opacity duration-150"
        style={{ left: 0, top: 0 }}
      />
    </div>
  )
}
