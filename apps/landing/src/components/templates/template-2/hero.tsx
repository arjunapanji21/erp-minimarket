"use client"

import { useEffect, useRef } from "react"
import { useReducedMotion } from "./use-reduced-motion"
import gsap from "gsap"
import { DASHBOARD_LOGIN_URL } from "@/lib/landing-content"
import { ClientMarquee } from "./client-marquee"
import { T2_MQ } from "./motion"

/** Soft Studioix-style bottom glow; color tracks theme `--primary`. */
const HERO_PRIMARY_GLOW = [
  "radial-gradient(ellipse 90% 55% at 50% 100%, color-mix(in srgb, var(--primary, #455CE9) 48%, transparent), transparent 70%)",
  "radial-gradient(ellipse 58% 38% at 50% 92%, color-mix(in srgb, var(--primary, #455CE9) 32%, transparent), transparent 62%)",
].join(", ")

const stackLogos = [
  "Vite",
  "React",
  "Tauri",
  "Expo",
  "SQLite",
  "ElectricSQL",
  "shadcn/ui",
  "pnpm",
]

function StarBurst({ className = "" }: { className?: string }) {
  return (
    <svg
      className={className}
      width="82"
      height="82"
      viewBox="0 0 82 82"
      fill="none"
      aria-hidden
    >
      <path
        d="M39.2108 1.38038C39.8272 -0.424512 42.3799 -0.42452 42.9962 1.38038L52.2414 28.4537C52.4415 29.0397 52.9017 29.4999 53.4877 29.7L80.561 38.9452C82.3659 39.5616 82.3659 42.1142 80.561 42.7306L53.4877 51.9758C52.9017 52.1759 52.4415 52.6361 52.2414 53.2221L42.9962 80.2954C42.3799 82.1003 39.8272 82.1003 39.2108 80.2954L29.9657 53.2221C29.7655 52.6361 29.3053 52.1759 28.7193 51.9758L1.64601 42.7306C-0.158887 42.1142 -0.158895 39.5616 1.646 38.9452L28.7193 29.7C29.3053 29.4999 29.7655 29.0397 29.9657 28.4537L39.2108 1.38038Z"
        fill="white"
      />
    </svg>
  )
}

export function Template2Hero() {
  const rootRef = useRef<HTMLElement>(null)
  const reduceMotion = useReducedMotion()
  const wheelRef = useRef<HTMLDivElement>(null)

  // Entrance + wheel + parallax via gsap.matchMedia (Tailwind md = 768px).
  // Do not nest gsap.context() inside matchMedia — it owns the context.
  useEffect(() => {
    if (reduceMotion || !rootRef.current) return

    const root = rootRef.current
    const mm = gsap.matchMedia()

    // Desktop: fuller entrance timeline
    mm.add(
      T2_MQ.desktopMotion,
      () => {
        gsap
          .timeline({ defaults: { ease: "power3.out" } })
          .from("[data-t2-badge]", { y: 24, opacity: 0, duration: 0.55 })
          .from(
            "[data-t2-headline]",
            { y: 40, opacity: 0, duration: 0.75 },
            "-=0.3",
          )
          .from(
            "[data-t2-support]",
            { y: 20, opacity: 0, duration: 0.5 },
            "-=0.4",
          )
          .from(
            "[data-t2-marquee]",
            { y: 20, opacity: 0, duration: 0.55 },
            "-=0.3",
          )
          .from(
            "[data-t2-scroll]",
            { y: 12, opacity: 0, duration: 0.45 },
            "-=0.25",
          )
          .from(
            "[data-t2-launchpad]",
            { y: 16, opacity: 0, duration: 0.5 },
            "-=0.3",
          )

        return () => {
          /* cleanup when it STOPS matching */
        }
      },
      root,
    )

    // Mobile: softer / shorter entrance (less travel, quicker)
    mm.add(
      T2_MQ.mobileMotion,
      () => {
        gsap
          .timeline({ defaults: { ease: "power2.out" } })
          .from("[data-t2-badge]", { y: 14, opacity: 0, duration: 0.4 })
          .from(
            "[data-t2-headline]",
            { y: 20, opacity: 0, duration: 0.5 },
            "-=0.2",
          )
          .from(
            "[data-t2-support]",
            { y: 12, opacity: 0, duration: 0.4 },
            "-=0.25",
          )
          .from(
            "[data-t2-marquee]",
            { y: 12, opacity: 0, duration: 0.4 },
            "-=0.2",
          )
          .from(
            "[data-t2-scroll]",
            { y: 8, opacity: 0, duration: 0.35 },
            "-=0.2",
          )
          .from(
            "[data-t2-launchpad]",
            { y: 10, opacity: 0, duration: 0.4 },
            "-=0.2",
          )

        return () => {
          /* cleanup when it STOPS matching */
        }
      },
      root,
    )

    // Scroll cue bounce — both breakpoints when motion is allowed
    mm.add(T2_MQ.motionOk, () => {
      const el = wheelRef.current
      if (!el) return
      const tween = gsap.to(el, {
        y: 8,
        duration: 0.9,
        repeat: -1,
        yoyo: true,
        ease: "power1.inOut",
      })
      return () => {
        tween.kill()
      }
    })

    // Starfield parallax — desktop pointer only (skip on touch/narrow)
    mm.add(T2_MQ.desktopMotion, () => {
      const onMove = (e: MouseEvent) => {
        const x = (e.clientX / window.innerWidth - 0.5) * 40
        const y = (e.clientY / window.innerHeight - 0.5) * 24
        root.style.backgroundPosition = `${x}px ${y}px`
      }

      root.style.backgroundPosition = "0px 0px"
      window.addEventListener("mousemove", onMove, { passive: true })
      return () => {
        window.removeEventListener("mousemove", onMove)
        root.style.backgroundPosition = "0px 0px"
      }
    })

    return () => {
      mm.revert()
    }
  }, [reduceMotion])

  return (
    <section
      ref={rootRef}
      className="relative h-fit min-h-screen w-full md:h-screen"
      style={{
        backgroundImage: 'url("/images/stars.png")',
        backgroundPosition: "0px 0px",
        backgroundRepeat: "repeat",
      }}
    >
      {/* Soft bottom/center glow — theme primary (starfield stays visible underneath) */}
      <div
        className="pointer-events-none absolute inset-0 z-0"
        aria-hidden
        style={{ backgroundImage: HERO_PRIMARY_GLOW }}
      />

      <div className="relative z-10 flex h-full w-full flex-col items-center justify-between gap-20 px-3 pb-12 md:gap-0 md:px-0 md:pt-32">
        {/* TOP: badge + headline + marquee (Studioix grouping) */}
        <div className="flex w-full flex-col items-center">
          <div className="mt-[7rem] flex flex-col items-center md:mt-8 md:items-start md:gap-1">
            <div
              data-t2-badge
              className="inline-flex w-full items-center justify-center gap-2 py-4 md:gap-4"
            >
              <div className="aspect-square h-3 animate-pulse rounded-full bg-green-600 md:h-3.5" />
              <h4 className="font-[family-name:var(--font-t2-body)] text-base text-white md:text-xl">
                <span className="opacity-80">Offline-first kit</span>
                {" — "}
                Web · Desktop · Mobile
              </h4>
            </div>

            {/* Mobile: single stacked headline */}
            <h2
              data-t2-headline
              className="gap-6 text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase md:hidden"
            >
              Build offline-first for all three
            </h2>

            {/* Desktop: line 1 — long lead-in (Studioix: “Build Your MVP in just”) */}
            <h2
              data-t2-headline
              className="hidden gap-6 text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase md:mt-0 md:block lg:text-8xl"
            >
              Build offline-first for
            </h2>

            {/* Desktop: short punch line + support row */}
            <div className="flex items-center gap-10">
              <h2
                data-t2-headline
                className="relative hidden shrink-0 gap-4 text-center font-[family-name:var(--font-t2-display)] text-5xl font-extrabold tracking-tighter text-white uppercase md:mt-0 md:block md:gap-6 lg:text-8xl"
              >
                all three
              </h2>
              <p
                data-t2-support
                className="hidden max-w-[56ch] text-start font-[family-name:var(--font-t2-body)] text-base text-white/80 uppercase md:block md:text-xl"
              >
                One monorepo for Vite web, Tauri desktop, and Expo mobile —
                local SQLite as the source of truth. Sync only when you need
                it.
              </p>
            </div>
          </div>

          {/* Marquee pill — mt on the pill itself (Studioix: ~12px under headline) */}
          <div
            data-t2-marquee
            className="flex w-full items-center justify-center px-3 md:px-0"
          >
            <div className="mt-1 w-fit overflow-hidden rounded-full bg-primary py-3 md:mt-3 md:max-w-4xl md:px-0 md:py-4">
              <ClientMarquee
                speed={28}
                gradient={false}
                pauseOnHover
                className="w-fit"
                fallback={
                  <h2 className="px-8 text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-8xl">
                    Local SQLite first
                  </h2>
                }
              >
                <h2 className="text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-8xl">
                  Local SQLite first
                </h2>
                <div className="mx-4 flex items-center md:mx-10">
                  <StarBurst className="hidden size-[82px] md:block" />
                  <StarBurst className="size-10 md:hidden" />
                </div>
                <h2 className="text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-8xl">
                  Sync when ready
                </h2>
                <div className="mx-4 flex items-center md:mx-10">
                  <StarBurst className="hidden size-[82px] md:block" />
                  <StarBurst className="size-10 md:hidden" />
                </div>
              </ClientMarquee>
            </div>
          </div>

          {/* Mobile support + CTA (Studioix pattern) */}
          <div className="z-10 mt-4 w-full md:hidden">
            <p
              data-t2-support
              className="w-full text-center font-[family-name:var(--font-t2-body)] text-base text-white/80 uppercase"
            >
              Local SQLite first. Web, Tauri, and Expo from one kit.
            </p>
            <div className="mt-6 flex w-full flex-col gap-2">
              <a
                href={DASHBOARD_LOGIN_URL}
                className="group relative inline-flex h-12 overflow-hidden rounded-full p-[3px] focus:outline-none"
              >
                <span className="absolute inset-[-1000%] animate-[spin_2s_linear_infinite] bg-[conic-gradient(from_90deg_at_50%_50%,#67DBFF_0%,#393BB2_50%,#67DBFF_100%)]" />
                <span className="inline-flex h-full w-full cursor-pointer items-center justify-center rounded-full bg-black px-2.5 py-1 font-[family-name:var(--font-t2-body)] text-base font-medium text-white backdrop-blur-3xl md:px-6">
                  Open Dashboard
                </span>
              </a>
            </div>
          </div>
        </div>

        {/* BOTTOM: scroll cue (row) + launchpad / logo strip */}
        <div className="flex h-full w-full flex-col-reverse items-center justify-between md:flex-col">
          <a data-t2-scroll href="#agency-reel">
            <div className="z-10 mt-12 flex items-center gap-4">
              <div className="flex h-12 w-7 items-start justify-center rounded-full border-2 border-white">
                <div
                  ref={wheelRef}
                  className="mt-2 h-4 w-[2.5px] rounded-full bg-white"
                />
              </div>
              <p className="hidden font-[family-name:var(--font-t2-body)] text-base font-normal text-white uppercase md:block md:text-lg">
                Learn More
              </p>
            </div>
          </a>

          <div
            data-t2-launchpad
            className="mx-auto flex w-full max-w-[1600px] flex-col items-start px-3 md:px-20 lg:px-4 xl:px-24"
          >
            <h2 className="w-full text-center font-[family-name:var(--font-t2-body)] text-base text-white uppercase opacity-80 md:text-start md:text-lg md:opacity-100">
              Launchpad for Innovation
            </h2>
            <div className="mt-4 flex min-h-12 w-full items-center py-2 md:min-h-[5.5rem] md:py-3">
              <div className="flex flex-1 overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_20%,black_80%,transparent)]">
                <ClientMarquee
                  speed={40}
                  direction="right"
                  gradient={false}
                  fallback={
                    <div className="flex items-center">
                      {stackLogos.map((logo) => (
                        <span
                          key={logo}
                          className="mx-6 font-[family-name:var(--font-t2-display)] text-xl font-semibold tracking-tight text-white/55 uppercase md:mx-8 md:text-3xl md:text-white/50"
                        >
                          {logo}
                        </span>
                      ))}
                    </div>
                  }
                >
                  {stackLogos.concat(stackLogos).map((logo, i) => (
                    <span
                      key={`${logo}-${i}`}
                      className="mx-6 font-[family-name:var(--font-t2-display)] text-xl font-semibold tracking-tight text-white/55 uppercase md:mx-8 md:text-3xl md:text-white/50"
                    >
                      {logo}
                    </span>
                  ))}
                </ClientMarquee>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
