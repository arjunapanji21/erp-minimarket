"use client"

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useReducedMotion } from "./use-reduced-motion"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { X } from "lucide-react"
import { DASHBOARD_LOGIN_URL } from "@/lib/landing-content"
import { CustomCursor } from "./custom-cursor"
import { T2_MQ } from "./motion"
import { SurfaceVisual, type SurfaceTone } from "./surface-visual"

gsap.registerPlugin(ScrollTrigger)

type CollageTile = {
  tone: SurfaceTone
  title: string
  className: string
}

/** Kit surface collage — substitutes for Studioix `/gif/showcase.gif`. */
const COLLAGE: CollageTile[] = [
  {
    tone: "pos",
    title: "Web dashboard",
    className: "left-[2%] top-[4%] h-[48%] w-[44%] md:left-[3%] md:top-[5%]",
  },
  {
    tone: "projects",
    title: "Tauri desktop",
    className: "right-[2%] top-[3%] h-[54%] w-[48%] md:right-[3%] md:top-[4%]",
  },
  {
    tone: "tasks",
    title: "Expo mobile",
    className:
      "bottom-[6%] left-[4%] h-[42%] w-[32%] md:bottom-[7%] md:left-[6%] md:w-[28%]",
  },
  {
    tone: "analytics",
    title: "Local analytics",
    className:
      "right-[4%] bottom-[5%] h-[40%] w-[42%] md:right-[6%] md:bottom-[6%]",
  },
  {
    tone: "sqlite",
    title: "SQLite sync",
    className:
      "top-[34%] left-[32%] h-[34%] w-[34%] md:top-[32%] md:left-[34%] md:w-[30%]",
  },
  {
    tone: "messages",
    title: "Kit messaging",
    className:
      "bottom-[24%] left-[38%] hidden h-[26%] w-[26%] md:bottom-[26%] md:left-[40%] md:block",
  },
]

const MODAL_SURFACES: { tone: SurfaceTone; title: string; caption: string }[] =
  [
    { tone: "pos", title: "Web", caption: "Vite + shadcn dashboard" },
    { tone: "projects", title: "Tauri", caption: "Native desktop shell" },
    { tone: "tasks", title: "Expo", caption: "iOS & Android from one app" },
  ]

function ShowreelCollage({ animate }: { animate: boolean }) {
  return (
    <div
      data-t2-reel-media
      className="absolute inset-0 overflow-hidden bg-[#05070c]"
      aria-hidden
    >
      <div
        className="absolute inset-0 opacity-50"
        style={{
          backgroundImage:
            "radial-gradient(1px 1px at 18% 22%, rgba(255,255,255,0.45), transparent), radial-gradient(1px 1px at 72% 58%, rgba(255,255,255,0.3), transparent)",
          backgroundSize: "160px 160px, 220px 220px",
        }}
      />
      {COLLAGE.map((tile) => (
        <div
          key={tile.title}
          data-t2-reel-tile
          className={`absolute overflow-hidden rounded-xl shadow-[0_20px_60px_rgba(0,0,0,0.55)] ring-1 ring-white/10 ${tile.className} ${
            animate ? "will-change-transform" : ""
          }`}
        >
          <SurfaceVisual tone={tile.tone} title={tile.title} />
        </div>
      ))}
    </div>
  )
}

function ShowreelModal({
  open,
  onClose,
  titleId,
}: {
  open: boolean
  onClose: () => void
  titleId: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    document.addEventListener("keydown", onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.removeEventListener("keydown", onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-[2147483005] flex items-center justify-center p-3 md:p-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <button
        type="button"
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
        aria-label="Close showreel"
        onClick={onClose}
      />
      <div className="relative z-10 flex max-h-[90dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3 md:px-8 md:pt-8">
          <div>
            <h2
              id={titleId}
              className="font-[family-name:var(--font-t2-display)] text-3xl font-extrabold tracking-tighter text-black uppercase md:text-5xl"
            >
              Kit surfaces
            </h2>
            <p className="mt-2 max-w-xl font-[family-name:var(--font-t2-body)] text-base text-black/70 md:text-lg">
              Web, Tauri, and Expo — one offline-first codebase on local SQLite.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-black/5 text-black transition-colors hover:bg-black/10"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="grid gap-3 px-5 pb-5 md:grid-cols-3 md:gap-4 md:px-8 md:pb-8">
          {MODAL_SURFACES.map((surface) => (
            <div key={surface.title} className="flex flex-col gap-2">
              <div className="aspect-[4/3] overflow-hidden rounded-xl ring-1 ring-black/10">
                <SurfaceVisual tone={surface.tone} title={surface.title} />
              </div>
              <p className="font-[family-name:var(--font-t2-display)] text-lg font-bold tracking-tight text-black uppercase">
                {surface.title}
              </p>
              <p className="font-[family-name:var(--font-t2-body)] text-sm text-black/60">
                {surface.caption}
              </p>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-3 border-t border-black/10 px-5 py-4 sm:flex-row sm:items-center sm:justify-between md:px-8">
          <p className="font-[family-name:var(--font-t2-body)] text-sm text-black/55">
            ® 2026 Tauri-Expo Kit
          </p>
          <a
            href={DASHBOARD_LOGIN_URL}
            className="inline-flex h-11 items-center justify-center rounded-full bg-[#455CE9] px-6 font-[family-name:var(--font-t2-body)] text-base font-medium text-white transition-colors hover:bg-[#455CE9]/90"
          >
            Open dashboard
          </a>
        </div>
      </div>
    </div>
  )
}

/**
 * Agency showreel — parity with Studioix `#agency-reel`:
 * tall full-bleed media, captions, Play cursor, click → modal.
 * Media is kit SurfaceVisual collage (no proprietary GIF).
 */
export function Template2Showreel() {
  const rootRef = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()
  const [hovering, setHovering] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const titleId = useId()

  const setReelHover = useCallback((on: boolean) => {
    setHovering(on)
    if (on) document.documentElement.dataset.t2ReelHover = "1"
    else delete document.documentElement.dataset.t2ReelHover
  }, [])

  useEffect(() => {
    return () => {
      delete document.documentElement.dataset.t2ReelHover
    }
  }, [])

  // Slow drift on collage tiles (desktop + motion ok) — GIF-like presence.
  useEffect(() => {
    if (reduceMotion || !rootRef.current) return

    const root = rootRef.current
    const mm = gsap.matchMedia()

    mm.add(T2_MQ.desktopMotion, () => {
      const tiles = root.querySelectorAll<HTMLElement>("[data-t2-reel-tile]")
      const tweens = [...tiles].map((tile, i) =>
        gsap.to(tile, {
          y: i % 2 === 0 ? -18 : 14,
          x: i % 3 === 0 ? 10 : -8,
          scale: 1.04,
          duration: 6 + (i % 3),
          ease: "sine.inOut",
          yoyo: true,
          repeat: -1,
          delay: i * 0.35,
        }),
      )

      const media = root.querySelector<HTMLElement>("[data-t2-reel-media]")
      let st: ScrollTrigger | undefined
      if (media) {
        st = ScrollTrigger.create({
          trigger: root,
          start: "top bottom",
          end: "bottom top",
          scrub: 0.6,
          onUpdate: (self) => {
            gsap.set(media, { y: self.progress * -40 })
          },
        })
      }

      return () => {
        tweens.forEach((t) => t.kill())
        st?.kill()
      }
    })

    return () => mm.revert()
  }, [reduceMotion])

  const openModal = () => {
    setReelHover(false)
    setModalOpen(true)
  }

  return (
    <>
      <div
        ref={rootRef}
        id="agency-reel"
        className="relative h-fit cursor-none bg-black"
        onMouseEnter={() => setReelHover(true)}
        onMouseLeave={() => setReelHover(false)}
      >
        <div className="absolute z-20 flex w-full flex-row items-center justify-between px-3 pt-10 font-[family-name:var(--font-t2-body)] text-base md:mt-5 md:px-20 md:pt-16 md:text-xl lg:px-40">
          <p className="font-[family-name:var(--font-t2-body)] text-lg text-white md:text-xl">
            Tauri-Expo Kit Showreel
          </p>
          <p className="font-[family-name:var(--font-t2-body)] text-lg text-white md:text-xl">
            ® 2026
          </p>
        </div>

        <button
          type="button"
          className="relative min-w-full cursor-none border-0 bg-transparent p-0 text-left md:min-w-[100vw]"
          aria-label="Play Tauri-Expo Kit showreel"
          onClick={openModal}
        >
          <div className="relative h-[90dvh] min-w-full object-cover md:h-[125vh]">
            <div className="absolute inset-0 z-10 bg-black/60" />
            <ShowreelCollage animate={!reduceMotion} />
          </div>
        </button>

        <div className="hidden md:block">
          <CustomCursor active={hovering && !modalOpen} label="Play" />
        </div>
      </div>

      <ShowreelModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        titleId={titleId}
      />
    </>
  )
}
