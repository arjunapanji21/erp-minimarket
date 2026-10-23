"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Image from "next/image"
import Link from "next/link"
import { motion, useReducedMotion } from "framer-motion"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { ArrowRight, ArrowUpRight } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  BRAND_NAME,
  DASHBOARD_LOGIN_URL,
  DASHBOARD_URL,
  PRODUCT_SUPPORT,
  aboutPoints,
  capabilities,
  capabilityFilters,
  pillars,
  platforms,
  stackItems,
  surfaces,
  syncBar,
  type CapabilityCategory,
} from "@/lib/landing-content"
import { TemplateSwitcher } from "@/components/template-switcher"
import { ProductChrome } from "./product-chrome"

gsap.registerPlugin(ScrollTrigger)

const navLinks = [
  { href: "#home", label: "Home" },
  { href: "#about", label: "About" },
  { href: "#platforms", label: "Platforms" },
  { href: "#capabilities", label: "Capabilities" },
  { href: "#stack", label: "Stack" },
] as const

function SectionEyebrow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-px w-6 bg-primary" aria-hidden />
      <p className="font-[family-name:var(--font-display)] text-xs font-semibold tracking-[0.16em] text-primary uppercase">
        {children}
      </p>
    </div>
  )
}

export function Template1Landing() {
  const rootRef = useRef<HTMLElement>(null)
  const reduceMotion = useReducedMotion()
  const [filter, setFilter] = useState<CapabilityCategory>("all")
  const [mobileOpen, setMobileOpen] = useState(false)

  const filteredCapabilities =
    filter === "all"
      ? capabilities
      : capabilities.filter((item) => item.category === filter)

  useEffect(() => {
    if (reduceMotion || !rootRef.current) return

    const ctx = gsap.context(() => {
      const heroTl = gsap.timeline({ defaults: { ease: "power3.out" } })
      heroTl
        .from("[data-hero-brand]", { y: 28, opacity: 0, duration: 0.7 })
        .from("[data-hero-headline]", { y: 36, opacity: 0, duration: 0.75 }, "-=0.35")
        .from("[data-hero-support]", { y: 24, opacity: 0, duration: 0.6 }, "-=0.4")
        .from("[data-hero-cta]", { y: 20, opacity: 0, duration: 0.55 }, "-=0.35")
        .from(
          "[data-hero-visual]",
          { x: 40, opacity: 0, duration: 1, ease: "power2.out" },
          "-=0.75",
        )

      gsap.utils.toArray<HTMLElement>("[data-reveal]").forEach((el) => {
        gsap.from(el, {
          scrollTrigger: {
            trigger: el,
            start: "top 88%",
            toggleActions: "play none none none",
          },
          y: 36,
          opacity: 0,
          duration: 0.7,
          ease: "power2.out",
        })
      })

      gsap.from("[data-pillar]", {
        scrollTrigger: {
          trigger: "[data-pillars]",
          start: "top 90%",
        },
        y: 20,
        opacity: 0,
        duration: 0.55,
        stagger: 0.08,
        ease: "power2.out",
      })
    }, rootRef)

    return () => ctx.revert()
  }, [reduceMotion])

  return (
    <main
      ref={rootRef}
      id="home"
      className="min-h-svh bg-[#f7f9fc] text-foreground"
      style={{
        backgroundImage:
          "radial-gradient(110% 70% at 0% -5%, color-mix(in srgb, var(--primary) 9%, transparent), transparent 52%), linear-gradient(180deg, #ffffff 0%, #f7f9fc 55%, #ffffff 100%)",
      }}
    >
      <TemplateSwitcher tone="light" />

      <div className="border-b border-border/70 bg-[#f3f5f8] text-[11px] tracking-wide text-muted-foreground">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-2 md:px-8">
          <p className="font-[family-name:var(--font-display)] font-medium tracking-[0.12em] text-foreground/70 uppercase">
            Offline-first web · desktop · mobile starter
          </p>
          <Link
            href={DASHBOARD_LOGIN_URL}
            className="hidden items-center gap-1.5 text-foreground/80 transition-colors hover:text-primary sm:inline-flex"
          >
            Open the dashboard
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-border/60 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5 md:px-8">
          <Link href="#home" className="flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt=""
              width={34}
              height={34}
              className="rounded-md"
              priority
            />
            <span className="font-[family-name:var(--font-display)] text-sm font-bold tracking-tight md:text-[15px]">
              {BRAND_NAME}
            </span>
          </Link>

          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 lg:flex"
          >
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="relative text-sm font-medium text-foreground/75 transition-colors hover:text-foreground after:absolute after:-bottom-1 after:left-0 after:h-0.5 after:w-full after:origin-left after:scale-x-0 after:bg-primary after:transition-transform hover:after:scale-x-100"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href={DASHBOARD_LOGIN_URL}>
                Open dashboard
                <ArrowUpRight data-icon="inline-end" />
              </Link>
            </Button>
            <button
              type="button"
              className="inline-flex size-9 items-center justify-center rounded-md border border-border lg:hidden"
              aria-expanded={mobileOpen}
              aria-label="Toggle menu"
              onClick={() => setMobileOpen((open) => !open)}
            >
              <span className="sr-only">Menu</span>
              <div className="flex w-4 flex-col gap-1">
                <span className="h-px w-full bg-foreground" />
                <span className="h-px w-full bg-foreground" />
                <span className="h-px w-full bg-foreground" />
              </div>
            </button>
          </div>
        </div>

        {mobileOpen ? (
          <div className="border-t border-border/60 bg-white px-5 py-4 lg:hidden">
            <nav className="flex flex-col gap-3" aria-label="Mobile">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="text-sm font-medium text-foreground/80"
                  onClick={() => setMobileOpen(false)}
                >
                  {link.label}
                </a>
              ))}
              <Button asChild size="sm" className="mt-2 w-full">
                <Link href={DASHBOARD_LOGIN_URL}>Open dashboard</Link>
              </Button>
            </nav>
          </div>
        ) : null}
      </header>

      <section className="relative overflow-hidden border-b border-border/50 bg-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_60%_at_0%_0%,color-mix(in_srgb,var(--primary)_10%,transparent),transparent_55%)]" />
        <div className="mx-auto grid max-w-6xl lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <div className="relative z-10 flex flex-col justify-center px-5 py-14 md:px-8 md:py-20 lg:py-24">
            <div data-hero-brand>
              <SectionEyebrow>Cross-platform starter</SectionEyebrow>
              <p className="mt-4 font-[family-name:var(--font-display)] text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl md:text-6xl lg:text-[4.25rem] lg:leading-[1.05]">
                {BRAND_NAME}
              </p>
            </div>
            <h1
              data-hero-headline
              className="mt-5 max-w-lg font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-foreground sm:text-3xl md:text-[2rem]"
            >
              Offline first.{" "}
              <span className="text-primary">Ship everywhere.</span>
            </h1>
            <p
              data-hero-support
              className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground md:text-lg"
            >
              {PRODUCT_SUPPORT}
            </p>
            <div data-hero-cta className="mt-8 flex flex-wrap items-center gap-3">
              <motion.div
                whileHover={reduceMotion ? undefined : { y: -2 }}
                whileTap={reduceMotion ? undefined : { scale: 0.98 }}
              >
                <Button asChild size="lg" className="h-11 px-5 text-base">
                  <Link href={DASHBOARD_LOGIN_URL}>
                    Open dashboard
                    <ArrowUpRight data-icon="inline-end" />
                  </Link>
                </Button>
              </motion.div>
              <Button
                asChild
                variant="ghost"
                size="lg"
                className="h-11 px-3 text-base text-foreground/80 hover:text-primary"
              >
                <a href="#platforms">
                  Explore platforms
                  <ArrowRight data-icon="inline-end" />
                </a>
              </Button>
            </div>
          </div>

          <div
            data-hero-visual
            className="relative min-h-[300px] border-t border-border/40 lg:min-h-[560px] lg:border-t-0 lg:border-l lg:border-primary/30"
          >
            <ProductChrome />
            <p className="absolute right-4 bottom-3 z-10 flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground">
              Web · Tauri · Expo
              <ArrowUpRight className="size-3" aria-hidden />
            </p>
          </div>
        </div>
      </section>

      <section
        data-pillars
        className="border-b border-border/60 bg-[#f7f9fc]"
        aria-label="Platform pillars"
      >
        <div className="mx-auto grid max-w-6xl divide-y divide-border/70 md:grid-cols-3 md:divide-x md:divide-y-0">
          {pillars.map((pillar) => {
            const Icon = pillar.icon
            return (
              <div
                key={pillar.title}
                data-pillar
                className="flex items-start gap-3 px-5 py-6 md:px-8"
              >
                <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                <div>
                  <p className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-tight">
                    {pillar.title}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{pillar.body}</p>
                </div>
              </div>
            )
          })}
        </div>
      </section>

      <section id="platforms" className="bg-white px-5 py-20 md:px-8 md:py-28">
        <div className="mx-auto max-w-6xl">
          <div data-reveal className="max-w-2xl">
            <h2 className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight md:text-4xl">
              From browser dashboard to native shells.
            </h2>
            <p className="mt-3 text-lg text-muted-foreground">
              Pick the surface that matches how your team ships — the kit is
              wired for all three.
            </p>
          </div>

          <div className="mt-12 grid gap-5 lg:grid-cols-2">
            {platforms.map((platform, index) => {
              const Icon = platform.icon
              return (
                <motion.article
                  key={platform.title}
                  data-reveal
                  initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                  whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-8%" }}
                  transition={{ duration: 0.45, delay: index * 0.08 }}
                  className="relative overflow-hidden rounded-xl bg-[#f3f5f8] px-6 py-8 md:px-8 md:py-10"
                >
                  <p className="font-[family-name:var(--font-display)] text-xs font-semibold tracking-[0.14em] text-primary uppercase">
                    {platform.eyebrow}
                  </p>
                  <h3 className="mt-3 max-w-sm font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight">
                    {platform.title}
                  </h3>
                  <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground md:text-base">
                    {platform.body}
                  </p>
                  <Link
                    href={platform.href}
                    className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-primary transition-colors hover:text-primary/80"
                  >
                    {platform.cta}
                    <ArrowUpRight className="size-4" aria-hidden />
                  </Link>
                  <Icon
                    className="pointer-events-none absolute right-6 bottom-6 size-16 text-primary/15 md:size-20"
                    aria-hidden
                  />
                </motion.article>
              )
            })}
          </div>

          <a
            href={syncBar.href}
            data-reveal
            className="mt-5 flex items-center gap-4 rounded-xl border border-border/70 bg-white px-5 py-4 transition-colors hover:border-primary/40 hover:bg-[#f8fafc] md:px-6"
          >
            <syncBar.icon className="size-5 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-[family-name:var(--font-display)] text-sm font-semibold">
                {syncBar.title}
              </p>
              <p className="text-sm text-muted-foreground">{syncBar.body}</p>
            </div>
            <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
          </a>
        </div>
      </section>

      <section
        id="capabilities"
        className="border-y border-border/50 bg-[#f5f7fa] px-5 py-20 md:px-8 md:py-28"
      >
        <div className="mx-auto max-w-6xl">
          <div
            data-reveal
            className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
          >
            <div className="max-w-xl">
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight md:text-4xl">
                What ships in the dashboard
              </h2>
              <p className="mt-3 text-lg text-muted-foreground">
                Working product surfaces you can extend — not empty placeholders.
              </p>
            </div>
            <Link
              href={DASHBOARD_URL}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary"
            >
              Open the app
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>

          <div
            className="mt-8 flex flex-wrap gap-2"
            role="tablist"
            aria-label="Capability filters"
          >
            {capabilityFilters.map((item) => {
              const active = filter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item.id)}
                  className={
                    active
                      ? "rounded-lg bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground"
                      : "rounded-lg border border-border bg-white px-3.5 py-2 text-sm font-medium text-foreground/75 transition-colors hover:border-primary/40 hover:text-foreground"
                  }
                >
                  {item.label}
                </button>
              )
            })}
          </div>

          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredCapabilities.map((item, index) => {
              const Icon = item.icon
              return (
                <motion.li
                  key={item.title}
                  layout
                  initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: index * 0.03 }}
                  className="list-none rounded-xl border border-border/80 bg-white p-5"
                >
                  <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="size-5" aria-hidden />
                  </div>
                  <h3 className="mt-4 font-[family-name:var(--font-display)] text-base font-semibold tracking-tight">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {item.body}
                  </p>
                  <Link
                    href={DASHBOARD_LOGIN_URL}
                    className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary"
                  >
                    Try it
                    <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                </motion.li>
              )
            })}
          </ul>
        </div>
      </section>

      <section id="about" className="bg-white px-5 py-20 md:px-8 md:py-28">
        <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-16">
          <div data-reveal>
            <SectionEyebrow>About the kit</SectionEyebrow>
            <h2 className="mt-4 font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight md:text-4xl">
              Start from a working offline product, not a blank repo.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-muted-foreground md:text-lg">
              Clone the monorepo, run the dashboard, wrap it for desktop, and
              extend the same data model to Expo. Local SQLite keeps you
              productive; sync is optional until you need it.
            </p>
            <a
              href="#stack"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-primary"
            >
              See the stack
              <ArrowUpRight className="size-4" aria-hidden />
            </a>
          </div>

          <ul className="grid gap-5 sm:grid-cols-2">
            {aboutPoints.map((point, index) => {
              const Icon = point.icon
              return (
                <motion.li
                  key={point.title}
                  data-reveal
                  initial={reduceMotion ? false : { opacity: 0, y: 16 }}
                  whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                  viewport={{ once: true, margin: "-10%" }}
                  transition={{ duration: 0.4, delay: index * 0.05 }}
                  className="list-none"
                >
                  <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <Icon className="size-5" aria-hidden />
                  </div>
                  <h3 className="mt-3 font-[family-name:var(--font-display)] text-base font-semibold tracking-tight">
                    {point.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {point.body}
                  </p>
                </motion.li>
              )
            })}
          </ul>
        </div>
      </section>

      <section className="border-y border-border/50 bg-[#0b1220] px-5 py-20 text-white md:px-8 md:py-28">
        <div className="mx-auto max-w-6xl">
          <div
            data-reveal
            className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between"
          >
            <div className="max-w-xl">
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight md:text-4xl">
                Built for surfaces that stay useful offline.
              </h2>
              <p className="mt-3 text-base text-white/65 md:text-lg">
                Same approach across contexts: local data first, sync when the
                network returns.
              </p>
            </div>
            <Link
              href={DASHBOARD_LOGIN_URL}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-300"
            >
              Start in the dashboard
              <ArrowUpRight className="size-4" aria-hidden />
            </Link>
          </div>

          <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {surfaces.map((surface, index) => (
              <motion.li
                key={surface.title}
                data-reveal
                initial={reduceMotion ? false : { opacity: 0, y: 18 }}
                whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-8%" }}
                transition={{ duration: 0.4, delay: index * 0.04 }}
                className="list-none overflow-hidden rounded-xl border border-white/10 bg-[linear-gradient(160deg,rgba(0,113,223,0.22),rgba(255,255,255,0.04))] p-6"
              >
                <h3 className="font-[family-name:var(--font-display)] text-lg font-semibold tracking-tight">
                  {surface.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-white/65">
                  {surface.body}
                </p>
              </motion.li>
            ))}
          </ul>
        </div>
      </section>

      <section id="stack" className="bg-white px-5 py-16 md:px-8 md:py-20">
        <div className="mx-auto max-w-6xl" data-reveal>
          <h2 className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight md:text-3xl">
            Stack support
          </h2>
          <p className="mt-2 max-w-xl text-muted-foreground">
            Proven tools wired together so you can focus on product, not glue.
          </p>
          <ul className="mt-10 flex flex-wrap gap-3">
            {stackItems.map((item) => (
              <li
                key={item}
                className="list-none rounded-lg border border-border bg-[#f7f9fc] px-4 py-2.5 font-[family-name:var(--font-display)] text-sm font-semibold tracking-tight text-foreground/80"
              >
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section
        data-reveal
        className="relative overflow-hidden border-t border-border/60 bg-[linear-gradient(105deg,color-mix(in_srgb,var(--primary)_12%,#ffffff)_0%,#ffffff_45%,color-mix(in_srgb,#0ea5e9_8%,#f5f7fa)_100%)]"
      >
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-5 py-16 md:flex-row md:items-center md:justify-between md:px-8 md:py-20">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-3xl font-bold tracking-tight md:text-4xl">
              Ready to build offline-first?
            </h2>
            <p className="mt-3 max-w-lg text-muted-foreground">
              Local demo login — any email and password. Point{" "}
              <code className="text-sm text-foreground/80">
                NEXT_PUBLIC_DASHBOARD_URL
              </code>{" "}
              at your Vite app when you deploy.
            </p>
          </div>
          <motion.div
            whileHover={reduceMotion ? undefined : { scale: 1.02 }}
            whileTap={reduceMotion ? undefined : { scale: 0.98 }}
          >
            <Button asChild size="lg" className="h-11 px-6 text-base">
              <Link href={DASHBOARD_LOGIN_URL}>
                Go to login
                <ArrowUpRight data-icon="inline-end" />
              </Link>
            </Button>
          </motion.div>
        </div>
      </section>

      <footer className="border-t border-border/60 bg-[#0f141c] text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-[1.2fr_1fr_1fr] md:px-8">
          <div>
            <div className="flex items-center gap-2.5">
              <Image
                src="/logo.png"
                alt=""
                width={28}
                height={28}
                className="rounded-md"
              />
              <span className="font-[family-name:var(--font-display)] text-sm font-bold">
                {BRAND_NAME}
              </span>
            </div>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/60">
              Offline-first starter for web dashboards, Tauri desktop, and Expo
              mobile.
            </p>
          </div>
          <div>
            <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold">
              Explore
            </h3>
            <ul className="mt-4 space-y-2 text-sm text-white/65">
              {navLinks.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="transition-colors hover:text-white">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold">
              Product
            </h3>
            <ul className="mt-4 space-y-2 text-sm text-white/65">
              <li>
                <Link
                  href={DASHBOARD_URL}
                  className="transition-colors hover:text-white"
                >
                  Dashboard
                </Link>
              </li>
              <li>
                <Link
                  href={DASHBOARD_LOGIN_URL}
                  className="transition-colors hover:text-white"
                >
                  Login
                </Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-white/10">
          <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-white/45 md:px-8">
            © {new Date().getFullYear()} {BRAND_NAME}. Offline-first starter ·
            web · Tauri · Expo.
          </p>
        </div>
      </footer>
    </main>
  )
}
