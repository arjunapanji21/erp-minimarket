"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { useReducedMotion } from "./use-reduced-motion"
import { ArrowRight } from "lucide-react"
import { BRAND_NAME, DASHBOARD_LOGIN_URL } from "@/lib/landing-content"

/**
 * Studioix navbar CTA — reverse-engineered from studioix.shadcn.io
 * Technique: overflow-hidden pill + p-[3px] + absolute inset-[-1000%]
 * conic-gradient spun with animate-[spin_2s_linear_infinite]; inner black fill.
 */
function Template2NavCta({
  className,
  onClick,
}: {
  className?: string
  onClick?: () => void
}) {
  return (
    <Link
      href={DASHBOARD_LOGIN_URL}
      onClick={onClick}
      className={`group relative inline-flex h-12 overflow-hidden rounded-full p-[3px] focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2 focus:ring-offset-slate-50 ${className ?? ""}`}
    >
      <span
        className="absolute inset-[-1000%] animate-[spin_2s_linear_infinite] bg-[conic-gradient(from_90deg_at_50%_50%,#67DBFF_0%,#393BB2_50%,#000_100%)] motion-reduce:animate-none"
        aria-hidden
      />
      <span className="inline-flex h-full w-full cursor-pointer items-center justify-center rounded-full bg-black px-4 py-1 font-[family-name:var(--font-t2-body)] text-base font-medium text-white backdrop-blur-3xl md:px-6">
        Open Dashboard
        <ArrowRight className="ml-2 size-6 shrink-0" aria-hidden />
      </span>
    </Link>
  )
}

export const t2NavLinks = [
  { href: "#portfolio", label: "Showcase" },
  { href: "#how-it-works", label: "How It Works" },
  { href: "#services", label: "Capabilities" },
  { href: "#pricing", label: "Paths" },
  { href: "#faqs", label: "FAQs" },
] as const

/** Studioix nav scramble — reverse-engineered from studioix.shadcn.io */
const STUDIOIX_SCRAMBLE_CHARS = "!@#$%^&*():{};|,.<>/?"
const STUDIOIX_SCRAMBLE_INTERVAL_MS = 50

function Template2NavLink({ href, label }: { href: string; label: string }) {
  const reduceMotion = useReducedMotion()
  const [display, setDisplay] = useState(label)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const clearScrambleInterval = () => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }

  /** Studioix `s`: stop ticks and restore the original label. */
  const stopScramble = () => {
    clearScrambleInterval()
    setDisplay(label)
  }

  /** Studioix `onMouseEnter`: 50ms ticks, L→R reveal at tick/2, stop at 2×length. */
  const startScramble = () => {
    if (reduceMotion) return
    clearScrambleInterval()
    let tick = 0
    intervalRef.current = setInterval(() => {
      setDisplay(
        label
          .split("")
          .map((char, index) => {
            if (tick / 2 > index) return char
            return STUDIOIX_SCRAMBLE_CHARS[
              Math.floor(Math.random() * STUDIOIX_SCRAMBLE_CHARS.length)
            ]!
          })
          .join("")
      )
      tick += 1
      if (tick >= 2 * label.length) stopScramble()
    }, STUDIOIX_SCRAMBLE_INTERVAL_MS)
  }

  useEffect(() => {
    setDisplay(label)
  }, [label])

  useEffect(() => () => clearScrambleInterval(), [])

  return (
    <a
      href={href}
      className="group relative cursor-pointer overflow-hidden py-2 font-[family-name:var(--font-t2-body)] text-lg font-normal text-white opacity-70 transition-opacity hover:text-white hover:opacity-100"
      onMouseEnter={startScramble}
      onMouseLeave={stopScramble}
      onFocus={startScramble}
      onBlur={stopScramble}
    >
      <span className="relative z-10 flex items-center gap-2">
        <span>{display}</span>
      </span>
    </a>
  )
}

export function Template2Nav() {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <header className="t2-nav-enter fixed top-0 z-[100] w-full bg-black/90 py-3 backdrop-blur-md md:py-2.5">
      <div className="mx-auto flex w-full max-w-[1600px] flex-row items-center justify-between px-3 md:px-0 lg:px-4 xl:px-24">
        <a
          href="#top"
          className="flex items-center gap-2.5 transition-transform duration-200 ease-in-out hover:scale-110"
        >
          <Image
            src="/logo.png"
            alt=""
            width={42}
            height={42}
            className="rounded-md md:hidden"
            priority
          />
          <div className="relative hidden h-[42px] w-[152px] items-center gap-2.5 md:flex">
            <Image src="/logo.png" alt="" width={36} height={36} className="rounded-md" priority />
            <span className="font-[family-name:var(--font-t2-display)] text-lg font-bold tracking-tight text-white">
              {BRAND_NAME}
            </span>
          </div>
        </a>

        <nav
          aria-label="Primary"
          className="absolute top-1/2 left-1/2 hidden -translate-x-1/2 -translate-y-1/2 items-center gap-8 md:inline-flex"
        >
          {t2NavLinks.map((link) => (
            <Template2NavLink key={link.href} href={link.href} label={link.label} />
          ))}
        </nav>

        <div className="flex items-center gap-4">
          <Template2NavCta />
          <button
            type="button"
            className="inline-flex size-10 items-center justify-center rounded-md border border-white/20 md:hidden"
            aria-expanded={mobileOpen}
            aria-label="Toggle menu"
            onClick={() => setMobileOpen((o) => !o)}
          >
            <div className="flex w-4 flex-col gap-1">
              <span className="h-px w-full bg-white" />
              <span className="h-px w-full bg-white" />
              <span className="h-px w-full bg-white" />
            </div>
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div className="border-t border-white/10 bg-black px-3 py-4 md:hidden">
          <nav className="flex flex-col gap-3" aria-label="Mobile">
            {t2NavLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="font-[family-name:var(--font-t2-body)] text-base text-white/80"
                onClick={() => setMobileOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <Template2NavCta className="mt-2 w-full" onClick={() => setMobileOpen(false)} />
          </nav>
        </div>
      ) : null}
    </header>
  )
}
