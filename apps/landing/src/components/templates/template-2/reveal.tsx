"use client"

import { type ReactNode, useEffect, useRef, useState } from "react"
import { useReducedMotion } from "./use-reduced-motion"

/**
 * Mount-safe scroll reveal: SSR + first client paint always use opacity-100.
 * Animation is armed only after mount via IntersectionObserver — never during hydrate.
 *
 * Note: Cursor’s embedded browser injects `data-cursor-ref` into the live DOM and can
 * falsely trigger React hydration attribute warnings. Verify in a normal Chrome window.
 */
export function Reveal({
  children,
  className = "",
  as: Tag = "div",
  delayMs = 0,
}: {
  children: ReactNode
  className?: string
  as?: "div" | "li" | "article" | "ul" | "section"
  delayMs?: number
}) {
  const ref = useRef<HTMLElement | null>(null)
  const reduceMotion = useReducedMotion()
  /** Always start visible so SSR HTML matches the first client paint. */
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    if (reduceMotion) {
      setVisible(true)
      return
    }

    const el = ref.current
    if (!el) return

    const alreadyInView =
      el.getBoundingClientRect().top < window.innerHeight * 0.92
    if (alreadyInView) {
      setVisible(true)
      return
    }

    // Post-hydrate only: hide below-fold nodes, then reveal on intersection.
    setVisible(false)
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        window.setTimeout(() => setVisible(true), delayMs)
        io.disconnect()
      },
      { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [reduceMotion, delayMs])

  return (
    <Tag
      ref={ref as never}
      className={`${className} transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        visible ? "translate-y-0 opacity-100" : "translate-y-5 opacity-0"
      }`}
    >
      {children}
    </Tag>
  )
}
