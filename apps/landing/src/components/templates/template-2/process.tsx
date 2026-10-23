"use client"

import { useEffect, useRef } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useReducedMotion } from "./use-reduced-motion"
import { workflowSteps } from "@/lib/landing-content"
import { CountUp } from "./count-up"
import { T2_MQ } from "./motion"

gsap.registerPlugin(ScrollTrigger)

export function Template2Process() {
  const rootRef = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    if (reduceMotion || !rootRef.current) return

    const root = rootRef.current
    const mm = gsap.matchMedia()

    // Desktop: side-slide + fade per step; stronger travel
    mm.add(
      T2_MQ.desktopMotion,
      () => {
        const intro = root.querySelector("[data-t2-process-intro]")
        if (intro) {
          gsap.from(intro, {
            y: 36,
            opacity: 0,
            duration: 0.7,
            ease: "power3.out",
            scrollTrigger: {
              trigger: intro,
              start: "top 85%",
              toggleActions: "play none none none",
            },
          })
        }

        root.querySelectorAll<HTMLElement>("[data-t2-process-step]").forEach((step) => {
          const alignEnd = step.dataset.align === "end"
          const card = step.querySelector("[data-t2-process-card]")
          if (!card) return

          gsap.from(card, {
            x: alignEnd ? 48 : -48,
            opacity: 0,
            duration: 0.75,
            ease: "power3.out",
            scrollTrigger: {
              trigger: step,
              start: "top 75%",
              toggleActions: "play none none none",
            },
          })
        })

        return () => {
          /* cleanup when it STOPS matching */
        }
      },
      root,
    )

    // Mobile: simple vertical fades (no horizontal slide)
    mm.add(
      T2_MQ.mobileMotion,
      () => {
        const intro = root.querySelector("[data-t2-process-intro]")
        if (intro) {
          gsap.from(intro, {
            y: 20,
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

        root.querySelectorAll<HTMLElement>("[data-t2-process-step]").forEach((step) => {
          const card = step.querySelector("[data-t2-process-card]")
          if (!card) return

          gsap.from(card, {
            y: 24,
            opacity: 0,
            duration: 0.5,
            ease: "power2.out",
            scrollTrigger: {
              trigger: step,
              start: "top 88%",
              toggleActions: "play none none none",
            },
          })
        })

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
    <div ref={rootRef} id="how-it-works" className="w-full bg-black">
      <div className="min-h-screen w-full md:px-10">
        <div className="w-full px-4 py-20 md:px-8 lg:px-10">
          <div data-t2-process-intro>
            <h2 className="mt-6 text-center font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-7xl">
              From Vision to Execution
            </h2>
            <p className="mx-auto mt-2 w-full max-w-[52ch] text-center font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
              A streamlined path from clone to multi-surface — designed for
              shipping, not ceremony.
            </p>
          </div>
        </div>

        <div className="relative mx-auto w-full max-w-7xl pb-20">
          {/* Center timeline line */}
          <div
            className="absolute top-0 bottom-0 left-3 w-px bg-white/15 md:left-1/2 md:-translate-x-px"
            aria-hidden
          />

          {workflowSteps.map((step, index) => {
            const alignEnd = index % 2 === 1
            return (
              <div
                key={step.step}
                data-t2-process-step
                data-align={alignEnd ? "end" : "start"}
                className="flex min-h-[40vh] w-full flex-col justify-start md:min-h-[50vh]"
              >
                <div className="sticky top-28 z-50 flex w-full flex-col items-center">
                  <div className="absolute left-3 flex h-10 w-10 items-center justify-center rounded-full bg-black md:left-1/2 md:-translate-x-5">
                    <div className="h-5 w-5 rounded-full bg-white p-2" />
                  </div>
                  <div
                    className={`relative flex w-full flex-col pb-8 pl-20 pr-3 md:pr-0 md:pl-0 md:pb-0 ${
                      alignEnd ? "md:items-end" : "md:items-start"
                    }`}
                  >
                    <div data-t2-process-card className="md:max-w-lg">
                      <div className="flex w-fit items-center justify-center rounded-xl bg-[#455CE9]/15 px-4 py-2 font-[family-name:var(--font-t2-body)] text-lg text-[#8fa3ff]">
                        Step{" "}
                        <CountUp
                          value={Number(step.step)}
                          display={step.step}
                          padStart={2}
                        />
                      </div>
                      <h3 className="mt-4 font-[family-name:var(--font-t2-display)] text-3xl font-semibold text-white md:text-5xl">
                        {step.title}
                      </h3>
                      <p className="mt-2 font-[family-name:var(--font-t2-body)] text-lg text-white opacity-80 md:text-xl">
                        {step.body}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
