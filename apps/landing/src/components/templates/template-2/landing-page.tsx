"use client"

import { TemplateSwitcher } from "@/components/template-switcher"
import { SmoothScroll } from "./smooth-scroll"
import { CursorFollower } from "./cursor-follower"
import { Template2Nav } from "./nav"
import { Template2Hero } from "./hero"
import { Template2Showreel } from "./showreel"
import { Template2Principles } from "./principles"
import { Template2Featured } from "./featured"
import { Template2Services } from "./services"
import { Template2Process } from "./process"
import { Template2Pricing } from "./pricing"
import { Template2Reviews } from "./reviews"
import { Template2Faq } from "./faq"
import { Template2Contact } from "./contact"
import { Template2Footer } from "./footer"

/**
 * Template 2 — Studioix-parity dark studio landing.
 * Structure, type, motion, and interaction mirror https://studioix.shadcn.io/
 * Content/branding is Tauri-Expo Kit (no proprietary media or verbatim copy).
 *
 * Hydration: Lenis / GSAP / marquee / cursor / reveal all defer browser work to
 * useEffect after mount so SSR HTML matches the first client paint.
 * Responsive motion uses gsap.matchMedia() at Tailwind md (768px) + reduced-motion.
 * If Cursor’s embedded browser reports attribute mismatches that are only
 * `data-cursor-ref="eNN"`, ignore them — verify in a normal Chrome window.
 */
export function Template2Landing() {
  return (
    <SmoothScroll>
      <main
        id="top"
        className="max-w-full min-h-svh select-none overflow-x-hidden bg-black text-white antialiased"
      >
        <TemplateSwitcher tone="dark" />
        <CursorFollower />
        <Template2Nav />
        <Template2Hero />
        <div className="relative">
          <Template2Showreel />
        </div>
        <Template2Principles />
        <Template2Featured />
        <Template2Services />
        <Template2Process />
        <Template2Pricing />
        <Template2Reviews />
        <Template2Faq />
        <Template2Contact />
        <Template2Footer />
      </main>
    </SmoothScroll>
  )
}
