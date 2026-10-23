"use client"

import { useRef, type ElementType, type HTMLAttributes } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useGSAP } from "@gsap/react"
import { T2_MQ } from "./motion"

gsap.registerPlugin(ScrollTrigger, useGSAP)

export type CountUpProps = {
  /** Target numeric value to count toward. */
  value: number
  /** Optional SSR / reduced-motion display override (defaults to formatted `value`). */
  display?: string
  prefix?: string
  suffix?: string
  /** Decimal places while animating (e.g. 1 → 3.5). */
  decimals?: number
  /** Zero-pad the integer portion (e.g. 2 → "01"). */
  padStart?: number
  duration?: number
  className?: string
  as?: ElementType
} & Omit<HTMLAttributes<HTMLElement>, "children">

function formatCount(
  n: number,
  {
    prefix = "",
    suffix = "",
    decimals = 0,
    padStart,
  }: {
    prefix?: string
    suffix?: string
    decimals?: number
    padStart?: number
  },
): string {
  const rounded =
    decimals > 0 ? Number(n.toFixed(decimals)) : Math.round(n)
  let core =
    decimals > 0 ? rounded.toFixed(decimals) : String(rounded)
  if (padStart && padStart > 0) {
    const [intPart, frac] = core.split(".")
    const padded = intPart.padStart(padStart, "0")
    core = frac !== undefined ? `${padded}.${frac}` : padded
  }
  return `${prefix}${core}${suffix}`
}

/**
 * Scroll-triggered GSAP count-up.
 *
 * SSR / first paint: final formatted value (no hydration mismatch).
 * After mount + prefers-reduced-motion: no-preference: resets to 0 and
 * animates to `value` once when scrolled into view.
 * Reduced motion: keeps the final value.
 */
export function CountUp({
  value,
  display,
  prefix = "",
  suffix = "",
  decimals = 0,
  padStart,
  duration = 1.15,
  className,
  as: Tag = "span",
  ...rest
}: CountUpProps) {
  const ref = useRef<HTMLElement>(null)
  const formatOpts = { prefix, suffix, decimals, padStart }
  const finalText = display ?? formatCount(value, formatOpts)

  useGSAP(
    () => {
      const el = ref.current
      if (!el) return

      const mm = gsap.matchMedia()

      mm.add(T2_MQ.motionOk, () => {
        const proxy = { n: 0 }
        el.textContent = formatCount(0, formatOpts)

        gsap.to(proxy, {
          n: value,
          duration,
          ease: "power2.out",
          snap:
            decimals > 0
              ? { n: 1 / 10 ** decimals }
              : { n: 1 },
          onUpdate: () => {
            el.textContent = formatCount(proxy.n, formatOpts)
          },
          onComplete: () => {
            el.textContent = finalText
          },
          scrollTrigger: {
            trigger: el,
            start: "top 90%",
            once: true,
          },
        })
      })

      return () => {
        mm.revert()
      }
    },
    {
      dependencies: [
        value,
        display,
        prefix,
        suffix,
        decimals,
        padStart,
        duration,
        finalText,
      ],
      revertOnUpdate: true,
    },
  )

  return (
    <Tag ref={ref} className={className} {...rest}>
      {finalText}
    </Tag>
  )
}
