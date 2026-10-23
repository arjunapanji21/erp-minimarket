"use client"

import { useEffect, useRef } from "react"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { useReducedMotion } from "./use-reduced-motion"
import { Code2, Layers } from "lucide-react"
import { featuredSurfaces } from "@/lib/landing-content"
import { SurfaceVisual } from "./surface-visual"
import { Reveal } from "./reveal"
import { T2_MQ } from "./motion"

gsap.registerPlugin(ScrollTrigger)

/**
 * Featured Surfaces — GSAP horizontal scrolling gallery
 * Pattern from https://demos.gsap.com/demo/horizontal-scrolling-gallery/
 * (CodePen dydpJzY): pin wrapper, scrub strip `x`, end = scrollWidth.
 *
 * Lenis bridge lives in smooth-scroll.tsx (`ScrollTrigger.update` on scroll).
 */
export function Template2Featured() {
  const sectionRef = useRef<HTMLElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const reduceMotion = useReducedMotion()

  // useEffect (not useLayoutEffect/useGSAP): keep SSR HTML identical to the first
  // client paint; only mutate transform/pin after hydration completes.
  useEffect(() => {
    if (reduceMotion || !wrapperRef.current || !trackRef.current) return

    const wrapper = wrapperRef.current
    const track = trackRef.current
    const mm = gsap.matchMedia()

    // Desktop-only: horizontal pin + scrub (section is `hidden md:block`)
    mm.add(T2_MQ.desktopMotion, () => {
      let pinWrapWidth = 0
      let horizontalScrollLength = 0

      const refresh = () => {
        pinWrapWidth = track.scrollWidth
        horizontalScrollLength = Math.max(0, pinWrapWidth - window.innerWidth)
      }

      refresh()

      // Demo mapping:
      //   .horiz-gallery-wrapper → wrapper (pinned trigger)
      //   .horiz-gallery-strip   → track (translated)
      //   start: "center center" → "top top" so title + tall cards fit the viewport
      gsap.to(track, {
        x: () => -horizontalScrollLength,
        ease: "none",
        scrollTrigger: {
          scrub: true,
          trigger: wrapper,
          pin: wrapper,
          start: "top top",
          end: () => `+=${pinWrapWidth}`,
          invalidateOnRefresh: true,
          anticipatePin: 1,
        },
      })

      ScrollTrigger.addEventListener("refreshInit", refresh)

      return () => {
        ScrollTrigger.removeEventListener("refreshInit", refresh)
        gsap.set(track, { clearProps: "transform,x" })
      }
    })

    return () => {
      mm.revert()
    }
  }, [reduceMotion])

  return (
    <>
      {/* Desktop horizontal gallery — pin wrapper, scrub track */}
      <section
        ref={sectionRef}
        id="portfolio"
        className="relative hidden w-full overflow-x-hidden md:block"
      >
        <div
          ref={wrapperRef}
          className="flex min-h-screen flex-col justify-center will-change-transform"
        >
          <h2 className="w-full text-center font-[family-name:var(--font-t2-display)] text-5xl font-semibold text-white uppercase md:text-7xl">
            Featured Surfaces
          </h2>
          <div className="flex items-center overflow-hidden pt-8">
            <div
              ref={trackRef}
              className="flex flex-nowrap gap-12 will-change-transform"
            >
              {featuredSurfaces.map((surface, index) => (
                <article
                  key={surface.title}
                  className={`group shrink-0 ${
                    index === 0 ? "ml-8 md:ml-32" : ""
                  } ${
                    index === featuredSurfaces.length - 1 ? "mr-16 md:mr-32" : ""
                  }`}
                >
                  <div className="relative h-[350px] w-[min(680px,70vw)] overflow-hidden rounded-[20px] lg:h-[520px]">
                    <div className="absolute inset-0 transition-transform duration-500 ease-in-out group-hover:scale-110">
                      <SurfaceVisual tone={surface.tone} title={surface.title} />
                    </div>
                  </div>
                  <div className="mt-8 max-w-[min(680px,70vw)]">
                    <div className="flex flex-wrap gap-4">
                      {surface.tags.map((tag) => (
                        <div
                          key={tag}
                          className="flex w-fit items-center rounded-full border border-[#272727] bg-[#090909] px-4 py-1.5 font-[family-name:var(--font-t2-body)] text-lg text-white md:text-xl"
                        >
                          {tag === surface.tags[0] ? (
                            <Code2 className="mr-2 size-5" aria-hidden />
                          ) : (
                            <Layers className="mr-2 size-5" aria-hidden />
                          )}
                          {tag}
                        </div>
                      ))}
                      <div className="flex w-fit items-center rounded-full bg-[#455CE9] px-4 py-1.5 font-[family-name:var(--font-t2-body)] text-lg text-white md:text-xl">
                        {surface.year}
                      </div>
                    </div>
                    <h3 className="mt-4 font-[family-name:var(--font-t2-display)] text-5xl font-semibold text-white uppercase opacity-80 transition-opacity duration-75 group-hover:opacity-100">
                      {surface.title}
                    </h3>
                    <p className="font-[family-name:var(--font-t2-body)] text-lg text-white opacity-80 md:text-xl">
                      {surface.body}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Mobile stacked list — CSS Reveal only (no pin/scrub) */}
      <section
        id="portfolio-mobile"
        className="w-full bg-black px-3 py-16 md:hidden"
      >
        <Reveal>
          <h2 className="text-center font-[family-name:var(--font-t2-display)] text-4xl font-semibold text-white uppercase">
            Featured Surfaces
          </h2>
        </Reveal>
        <ul className="mt-10 space-y-10">
          {featuredSurfaces.map((surface, index) => (
            <Reveal
              key={surface.title}
              as="li"
              delayMs={index * 40}
              className="list-none"
            >
              <div className="relative h-[220px] w-full overflow-hidden rounded-[20px]">
                <SurfaceVisual tone={surface.tone} title={surface.title} />
              </div>
              <h3 className="mt-4 font-[family-name:var(--font-t2-display)] text-3xl font-semibold text-white uppercase">
                {surface.title}
              </h3>
              <p className="mt-2 font-[family-name:var(--font-t2-body)] text-lg text-white/80">
                {surface.body}
              </p>
            </Reveal>
          ))}
        </ul>
      </section>
    </>
  )
}
