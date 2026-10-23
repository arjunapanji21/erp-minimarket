"use client"

import { useEffect, useRef } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useReducedMotion } from "./use-reduced-motion"
import { kitStats, studioPrinciples } from "@/lib/landing-content"
import { CountUp } from "./count-up"
import { T2_MQ } from "./motion"

gsap.registerPlugin(ScrollTrigger)

export function Template2Principles() {
  const rootRef = useRef<HTMLElement>(null)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (reduceMotion || !rootRef.current) return

    const root = rootRef.current
    const mm = gsap.matchMedia()

    // Desktop: stronger travel + card stagger
    mm.add(
      T2_MQ.desktopMotion,
      () => {
        const intro = root.querySelector("[data-t2-principles-intro]")
        if (intro) {
          gsap.from(intro, {
            y: 40,
            opacity: 0,
            duration: 0.75,
            ease: "power3.out",
            scrollTrigger: {
              trigger: intro,
              start: "top 85%",
              toggleActions: "play none none none",
            },
          })
        }

        const cards = root.querySelectorAll("[data-t2-principle]")
        if (cards.length) {
          gsap.from(cards, {
            y: 36,
            opacity: 0,
            duration: 0.65,
            stagger: 0.12,
            ease: "power3.out",
            scrollTrigger: {
              trigger: root.querySelector("[data-t2-principles-grid]"),
              start: "top 80%",
              toggleActions: "play none none none",
            },
          })
        }

        const stats = root.querySelector("[data-t2-principles-stats]")
        if (stats) {
          gsap.from(stats.querySelectorAll("[data-t2-stat]"), {
            y: 28,
            opacity: 0,
            duration: 0.6,
            stagger: 0.1,
            ease: "power3.out",
            scrollTrigger: {
              trigger: stats,
              start: "top 85%",
              toggleActions: "play none none none",
            },
          })
        }

        return () => {
          /* cleanup when it STOPS matching */
        }
      },
      root,
    )

    // Mobile: softer fades, lighter stagger
    mm.add(
      T2_MQ.mobileMotion,
      () => {
        const intro = root.querySelector("[data-t2-principles-intro]")
        if (intro) {
          gsap.from(intro, {
            y: 18,
            opacity: 0,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: {
              trigger: intro,
              start: "top 90%",
              toggleActions: "play none none none",
            },
          })
        }

        const cards = root.querySelectorAll("[data-t2-principle]")
        if (cards.length) {
          gsap.from(cards, {
            y: 16,
            opacity: 0,
            duration: 0.45,
            stagger: 0.06,
            ease: "power2.out",
            scrollTrigger: {
              trigger: root.querySelector("[data-t2-principles-grid]"),
              start: "top 88%",
              toggleActions: "play none none none",
            },
          })
        }

        const stats = root.querySelector("[data-t2-principles-stats]")
        if (stats) {
          gsap.from(stats.querySelectorAll("[data-t2-stat]"), {
            y: 14,
            opacity: 0,
            duration: 0.4,
            stagger: 0.05,
            ease: "power2.out",
            scrollTrigger: {
              trigger: stats,
              start: "top 90%",
              toggleActions: "play none none none",
            },
          })
        }

        return () => {
          /* cleanup when it STOPS matching */
        }
      },
      root,
    )

    return () => {
      mm.revert()
    }
  }, [reduceMotion])

  return (
    <section ref={rootRef} className="bg-black pt-12 pb-12 md:pt-0 md:pb-12">
      <div className="mx-auto max-w-[1600px] px-3 md:px-20 lg:px-8 xl:px-24">
        <div data-t2-principles-intro className="max-w-4xl">
          <h2 className="font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-7xl">
            Build Offline. Validate Smarter.
          </h2>
          <p className="mt-4 max-w-[52ch] font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
            Speed matters when you are shaping a product. Start with local
            SQLite, prove the flows on every surface, then add sync when real
            multi-device needs appear.
          </p>
        </div>

        <ul
          data-t2-principles-grid
          className="mt-14 grid gap-10 border-t border-white/10 pt-10 md:grid-cols-3"
        >
          {studioPrinciples.map((item) => (
            <li key={item.title} data-t2-principle className="list-none">
              <h3 className="font-[family-name:var(--font-t2-display)] text-2xl font-semibold text-white md:text-3xl">
                {item.title}
              </h3>
              <p className="mt-3 font-[family-name:var(--font-t2-body)] text-lg text-white/70 md:text-xl">
                {item.body}
              </p>
            </li>
          ))}
        </ul>

        <div data-t2-principles-stats className="mt-20">
          <h2 className="font-[family-name:var(--font-t2-display)] text-4xl font-bold tracking-tighter text-white uppercase md:text-5xl">
            Built for founders who ship
          </h2>
          <p className="mt-2 font-[family-name:var(--font-t2-body)] text-lg text-white/70 md:text-xl">
            What the kit is designed around — not marketing vanity.
          </p>
          <div className="mt-10 grid gap-8 sm:grid-cols-3">
            {kitStats.map((stat) => (
              <div key={stat.label} data-t2-stat>
                <CountUp
                  as="p"
                  value={Number(stat.value)}
                  display={stat.value}
                  className="font-[family-name:var(--font-t2-display)] text-6xl font-extrabold tracking-tighter text-white md:text-7xl"
                />
                <p className="mt-2 font-[family-name:var(--font-t2-body)] text-lg text-white/60 uppercase">
                  {stat.label}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
