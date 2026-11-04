"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import type { PublicSiteData } from "@/lib/public-site"

type Slide = {
  id: string
  title: string
  subtitle: string
  cta: string
  href: string
  tone: "accent" | "teal" | "amber"
}

function buildSlides(site: PublicSiteData): Slide[] {
  const name = site.config.storeName || "Toko"
  const tag = site.config.tagline || "Belanja kebutuhan harian lebih mudah"
  return [
    {
      id: "welcome",
      title: `Selamat datang di ${name}`,
      subtitle: tag,
      cta: "Lihat produk",
      href: "#rekomendasi",
      tone: "accent",
    },
    {
      id: "stock",
      title: "Katalog stok terkini",
      subtitle: site.publishedAt
        ? `Diperbarui ${new Date(site.publishedAt).toLocaleString("id-ID")}`
        : "Produk dipublikasikan dari outlet",
      cta: "Jelajahi katalog",
      href: "/produk",
      tone: "teal",
    },
    {
      id: "promo",
      title: "Cek promo & penawaran",
      subtitle: "Lihat promo aktif dari toko, lalu konfirmasi via WhatsApp",
      cta: "Lihat promo",
      href: "/promo",
      tone: "amber",
    },
  ]
}

const TONE: Record<Slide["tone"], string> = {
  accent:
    "bg-[linear-gradient(135deg,var(--store-accent)_0%,var(--store-accent-dark)_100%)]",
  teal: "bg-[linear-gradient(135deg,var(--store-accent-dark)_0%,var(--store-accent)_100%)]",
  amber:
    "bg-[linear-gradient(135deg,var(--store-chrome-dark,var(--store-accent-dark))_0%,var(--store-accent)_100%)]",
}

/** Pola hero carousel Alfagift — banner penuh + dots. */
export function HeroCarousel({ site }: { site: PublicSiteData }) {
  const slides = buildSlides(site)
  const [index, setIndex] = useState(0)

  useEffect(() => {
    const id = window.setInterval(() => {
      setIndex((i) => (i + 1) % slides.length)
    }, 5500)
    return () => window.clearInterval(id)
  }, [slides.length])

  const slide = slides[index]!

  return (
    <section className="mx-auto max-w-6xl px-4 pt-4 md:px-6">
      <div className="relative overflow-hidden rounded-xl">
        <div
          className={`relative flex min-h-[160px] flex-col justify-end p-6 text-white sm:min-h-[200px] md:min-h-[240px] md:p-10 ${TONE[slide.tone]}`}
        >
          <p className="text-xs font-semibold tracking-wide text-white/80 uppercase">
            Promo & info toko
          </p>
          <h2 className="mt-1 max-w-xl text-2xl font-bold tracking-tight sm:text-3xl">
            {slide.title}
          </h2>
          <p className="mt-2 max-w-lg text-sm text-white/90">{slide.subtitle}</p>
          <Link
            href={slide.href}
            className="mt-4 inline-flex w-fit items-center rounded-full bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-white/90"
          >
            {slide.cta}
          </Link>
        </div>

        <button
          type="button"
          aria-label="Sebelumnya"
          className="absolute top-1/2 left-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-neutral-800 shadow hover:bg-white"
          onClick={() => setIndex((i) => (i - 1 + slides.length) % slides.length)}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Berikutnya"
          className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-neutral-800 shadow hover:bg-white"
          onClick={() => setIndex((i) => (i + 1) % slides.length)}
        >
          <ChevronRightIcon className="size-4" />
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Slide ${i + 1}`}
              onClick={() => setIndex(i)}
              className={`size-2 rounded-full transition-colors ${
                i === index ? "bg-[var(--store-accent)]" : "bg-neutral-300"
              }`}
            />
          ))}
        </div>
        <Link
          href="/produk"
          className="text-sm font-medium text-[var(--store-accent)] hover:underline"
        >
          Lihat Semua
        </Link>
      </div>
    </section>
  )
}
