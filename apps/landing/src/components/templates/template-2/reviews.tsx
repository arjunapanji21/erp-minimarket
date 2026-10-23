"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { ScrollToPlugin } from "gsap/ScrollToPlugin"
import { useReducedMotion } from "./use-reduced-motion"
import { builderNotes } from "@/lib/landing-content"
import { T2_MQ } from "./motion"

gsap.registerPlugin(ScrollTrigger, ScrollToPlugin)

const PORTRAIT_TONES: Record<
  (typeof builderNotes)[number]["tone"],
  string
> = {
  indigo:
    "bg-[radial-gradient(ellipse_at_30%_20%,rgba(69,92,233,0.55)_0%,transparent_55%),linear-gradient(160deg,#1a1f3a_0%,#0a0a0a_70%)]",
  slate:
    "bg-[radial-gradient(ellipse_at_70%_10%,rgba(148,163,184,0.35)_0%,transparent_50%),linear-gradient(165deg,#1c1e24_0%,#090909_75%)]",
  teal:
    "bg-[radial-gradient(ellipse_at_25%_80%,rgba(45,212,191,0.3)_0%,transparent_50%),linear-gradient(155deg,#0f2422_0%,#0a0a0a_70%)]",
  amber:
    "bg-[radial-gradient(ellipse_at_80%_30%,rgba(245,158,11,0.28)_0%,transparent_50%),linear-gradient(170deg,#2a2114_0%,#0a0a0a_70%)]",
}

function QuoteMark({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      width="72"
      height="47"
      viewBox="0 0 72 47"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
    >
      <path
        d="M19.234 46.565L31.381 0H20.246L0 46.565H19.234ZM59.726 46.565L71.873 0H60.738L40.492 46.565H59.726Z"
        fill="white"
      />
    </svg>
  )
}

type Note = (typeof builderNotes)[number]

function NotePanel({
  note,
  index,
  total,
}: {
  note: Note
  index: number
  total: number
}) {
  return (
    <article
      data-t2-bn-panel
      data-t2-bn-index={index}
      className="relative flex min-h-[100svh] w-full flex-col justify-center bg-black px-3 py-16 md:px-20 lg:px-8 xl:px-24"
      aria-label={`Builder note ${index + 1} of ${total}: ${note.name}`}
    >
      <div className="mx-auto flex w-full max-w-[1600px] flex-col items-start justify-between gap-8 md:flex-row md:gap-20">
        <div
          className={`relative h-[22rem] w-full overflow-hidden rounded-xl md:h-[min(40rem,70vh)] md:w-[55%] ${PORTRAIT_TONES[note.tone]}`}
        >
          <div
            className="absolute inset-0 opacity-40 mix-blend-overlay"
            style={{
              backgroundImage:
                "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E\")",
            }}
            aria-hidden
          />
          <div className="absolute inset-0 flex items-center justify-center grayscale">
            <span className="font-[family-name:var(--font-t2-display)] text-7xl font-bold tracking-tighter text-white/25 uppercase md:text-9xl">
              {note.initials}
            </span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/50 to-transparent" />
        </div>

        <div className="flex w-full flex-col justify-between gap-4 md:h-[min(40rem,70vh)]">
          <div>
            <h3 className="font-[family-name:var(--font-t2-display)] text-3xl font-medium text-white uppercase md:text-4xl">
              {note.name}
            </h3>
            <p className="font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
              {note.role}
            </p>
          </div>

          <div className="flex flex-col items-start gap-4">
            <span
              className="mb-1 size-2.5 rounded-full bg-[#455CE9] shadow-[0_0_12px_4px_rgba(69,92,233,0.55)]"
              aria-hidden
            />
            <div className="relative aspect-square w-12 md:w-16">
              <QuoteMark className="h-full w-full" />
            </div>
            <p className="w-full text-start font-[family-name:var(--font-t2-display)] text-3xl font-medium tracking-tighter text-white uppercase md:text-5xl md:leading-[1] xl:text-6xl">
              {note.quote}
            </p>
          </div>
        </div>
      </div>
    </article>
  )
}

/**
 * Builder Notes — GSAP infinite looped panels
 * Pattern from https://demos.gsap.com/demo/infinite-looped-panels/
 * (CodePen VwbywPd): clone first panel → pin each (pinSpacing:false) →
 * snap to panel starts → wrap scroll at the seam.
 *
 * Mid-page adaptation of the demo wrap: while scroll is inside the panels band
 * (first pin → clone seam), crossing either edge jumps to the opposite seam.
 * Scrolling past the clone into FAQ (or above the intro) leaves the band and
 * stops wrapping. Chevrons/keyboard also wrap the note index. Mobile +
 * reduced-motion: stacked panels only (matchMedia skips pin/snap/wrap).
 */
export function Template2Reviews() {
  const rootRef = useRef<HTMLElement>(null)
  const panelsRef = useRef<HTMLDivElement>(null)
  const pinTriggersRef = useRef<ScrollTrigger[]>([])
  const programmaticRef = useRef(false)
  const reduceMotion = useReducedMotion()
  const [index, setIndex] = useState(0)
  const [loopReady, setLoopReady] = useState(false)
  const count = builderNotes.length

  useEffect(() => {
    const root = rootRef.current
    const container = panelsRef.current
    if (!root || !container) return

    const mm = gsap.matchMedia()
    const getScrollY = () =>
      window.scrollY || document.documentElement.scrollTop || 0
    const setScrollY = (y: number) => {
      // Native jump — works with Lenis (it syncs from the real scroll position)
      window.scrollTo(0, y)
      ScrollTrigger.update()
    }

    mm.add(T2_MQ.motionOk, () => {
      const intro = root.querySelector("[data-t2-bn-intro]")
      if (!intro) return
      gsap.from(intro, {
        y: 28,
        opacity: 0,
        duration: 0.7,
        ease: "power3.out",
        scrollTrigger: {
          trigger: intro,
          start: "top 85%",
          toggleActions: "play none none none",
        },
      })
    })

    mm.add(T2_MQ.desktopMotion, () => {
      if (reduceMotion) return

      const panels = gsap.utils.toArray<HTMLElement>(
        container.querySelectorAll("[data-t2-bn-panel]"),
      )
      if (panels.length === 0) return

      // Demo: copy the first panel to the end (seamless looping)
      const copy = panels[0]!.cloneNode(true) as HTMLElement
      copy.setAttribute("data-t2-bn-clone", "true")
      copy.setAttribute("aria-hidden", "true")
      copy.removeAttribute("data-t2-bn-panel")
      copy.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"))
      container.appendChild(copy)

      const pinTriggers = panels.map((panel, i) =>
        ScrollTrigger.create({
          trigger: panel,
          start: "top top",
          pin: true,
          pinSpacing: false,
          id: `t2-bn-pin-${i}`,
          onEnter: () => {
            if (!programmaticRef.current) setIndex(i)
          },
          onEnterBack: () => {
            if (!programmaticRef.current) setIndex(i)
          },
        }),
      )
      pinTriggersRef.current = pinTriggers

      let loopMin = 0
      let loopMax = 0

      const refreshBounds = () => {
        loopMin = pinTriggers[0]!.start
        loopMax = Math.max(loopMin + 1, copy.offsetTop - 1)
      }

      refreshBounds()
      setLoopReady(true)

      // Demo-style snap to nearest panel start (mid-page safe)
      const snapTrigger = ScrollTrigger.create({
        id: "t2-bn-snap",
        snap: {
          snapTo(progress, self) {
            if (!self) return progress
            const starts = pinTriggers.map((st) => st.start)
            const y = self.scroll()
            if (y < loopMin - 8 || y > loopMax + 8) return progress
            const snapScroll = gsap.utils.snap(starts, y)
            const maxScroll = ScrollTrigger.maxScroll(window) - 1
            const snapped = gsap.utils.normalize(0, maxScroll, snapScroll)
            if (snapped <= 0) return 1.05 / maxScroll
            if (snapped >= 1) return maxScroll / (maxScroll + 1.05)
            return snapped
          },
          duration: { min: 0.12, max: 0.35 },
          ease: "power1.inOut",
          delay: 0.05,
        },
      })

      const onRefreshInit = () => refreshBounds()
      ScrollTrigger.addEventListener("refreshInit", onRefreshInit)

      // Demo wrap via window.scrollTo — NOT ScrollTrigger.scroll (static API
      // does not exist). Band-scoped so FAQ / intro remain reachable.
      let wrapping = false
      const onScroll = () => {
        if (wrapping) return
        const scroll = getScrollY()
        if (scroll > loopMax && scroll < loopMax + window.innerHeight * 0.55) {
          wrapping = true
          setScrollY(loopMin + 1)
          requestAnimationFrame(() => {
            wrapping = false
          })
        } else if (
          scroll < loopMin + 1 &&
          scroll > loopMin - window.innerHeight * 0.55 &&
          scroll >= loopMin - 2
        ) {
          wrapping = true
          setScrollY(loopMax - 1)
          requestAnimationFrame(() => {
            wrapping = false
          })
        }
      }
      window.addEventListener("scroll", onScroll, { passive: true })

      ScrollTrigger.refresh()

      return () => {
        window.removeEventListener("scroll", onScroll)
        ScrollTrigger.removeEventListener("refreshInit", onRefreshInit)
        snapTrigger.kill()
        pinTriggers.forEach((t) => t.kill())
        pinTriggersRef.current = []
        copy.remove()
        setLoopReady(false)
      }
    })

    return () => {
      mm.revert()
      pinTriggersRef.current = []
      setLoopReady(false)
    }
  }, [reduceMotion])

  const scrollToPanel = useCallback(
    (targetIndex: number) => {
      const target = ((targetIndex % count) + count) % count
      setIndex(target)
      programmaticRef.current = true

      const clearProgrammatic = () => {
        window.setTimeout(() => {
          programmaticRef.current = false
        }, 650)
      }

      const st = pinTriggersRef.current[target]
      if (st && loopReady && !reduceMotion) {
        gsap.to(window, {
          duration: 0.55,
          ease: "power2.inOut",
          scrollTo: { y: st.start, autoKill: true },
          overwrite: "auto",
          onComplete: clearProgrammatic,
          onInterrupt: clearProgrammatic,
        })
        return
      }

      const el = panelsRef.current?.querySelector(
        `[data-t2-bn-panel][data-t2-bn-index="${target}"]`,
      )
      el?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      })
      clearProgrammatic()
    },
    [count, loopReady, reduceMotion],
  )

  const prev = useCallback(() => scrollToPanel(index - 1), [scrollToPanel, index])
  const next = useCallback(() => scrollToPanel(index + 1), [scrollToPanel, index])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const onKey = (e: KeyboardEvent) => {
      if (!root.contains(document.activeElement) && document.activeElement !== root)
        return
      if (e.key === "ArrowLeft") {
        e.preventDefault()
        prev()
      } else if (e.key === "ArrowRight") {
        e.preventDefault()
        next()
      }
    }
    root.addEventListener("keydown", onKey)
    return () => root.removeEventListener("keydown", onKey)
  }, [prev, next])

  return (
    <section
      ref={rootRef}
      id="builder-notes"
      className="relative bg-black"
      tabIndex={0}
      aria-roledescription="carousel"
      aria-label="Builder notes"
    >
      <div
        data-t2-bn-intro
        className="mx-auto w-full max-w-[1600px] px-3 pb-8 pt-20 text-center md:px-20 lg:px-8 xl:px-24"
      >
        <h2 className="mt-6 font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-7xl">
          Builder Notes
        </h2>
        <p className="mx-auto mt-2 max-w-[52ch] font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
          How founders use the kit to validate offline products without waiting
          on a backend.
        </p>
      </div>

      <div ref={panelsRef} data-t2-bn-panels className="relative w-full">
        {builderNotes.map((note, i) => (
          <NotePanel key={note.name} note={note} index={i} total={count} />
        ))}
      </div>

      <div className="pointer-events-none sticky bottom-0 z-30 -mt-24 flex w-full justify-center pb-6 md:pb-10">
        <div className="pointer-events-auto flex w-full max-w-[1600px] items-center justify-between bg-gradient-to-t from-black via-black/95 to-transparent px-3 pt-20 md:px-20 lg:px-8 xl:px-24">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={prev}
              aria-label="Previous builder note"
              className="flex aspect-square h-14 cursor-pointer items-center justify-center rounded-full bg-[#1E1E1E] text-white transition-colors hover:bg-[#455CE9]"
            >
              <ChevronLeft className="size-6" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={next}
              aria-label="Next builder note"
              className="flex aspect-square h-14 cursor-pointer items-center justify-center rounded-full bg-[#1E1E1E] text-white transition-colors hover:bg-[#455CE9]"
            >
              <ChevronRight className="size-6" strokeWidth={2} />
            </button>
          </div>

          <div
            className="flex items-center gap-1"
            role="tablist"
            aria-label="Builder notes"
          >
            {builderNotes.map((n, i) => (
              <button
                key={n.name}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={`Show note from ${n.name}`}
                onClick={() => scrollToPanel(i)}
                className={`h-2 rounded-full transition-all duration-300 ${
                  i === index
                    ? "w-10 bg-white"
                    : "w-5 bg-[#1E1E1E] hover:bg-white/40"
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
