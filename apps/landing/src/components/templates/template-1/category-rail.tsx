"use client"

import { useRef } from "react"
import {
  BabyIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CoffeeIcon,
  CookieIcon,
  DropletsIcon,
  HouseIcon,
  PackageIcon,
  ShoppingBagIcon,
  SparklesIcon,
  UtensilsIcon,
} from "lucide-react"

const ICONS = [
  UtensilsIcon,
  BabyIcon,
  CookieIcon,
  CoffeeIcon,
  DropletsIcon,
  HouseIcon,
  SparklesIcon,
  PackageIcon,
  ShoppingBagIcon,
]

type Props = {
  categories: string[]
}

/** Pola rail kategori Alfagift — chip horizontal + panah. */
export function CategoryRail({ categories }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const items =
    categories.length > 0
      ? categories
      : ["Kebutuhan Dapur", "Makanan", "Minuman", "Kebersihan", "Perawatan"]

  function scrollBy(dir: -1 | 1) {
    scroller.current?.scrollBy({ left: dir * 240, behavior: "smooth" })
  }

  return (
    <section className="mx-auto max-w-6xl px-4 py-4 md:px-6">
      <div className="relative">
        <button
          type="button"
          aria-label="Geser kiri"
          onClick={() => scrollBy(-1)}
          className="absolute top-1/2 -left-1 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full border border-neutral-200 bg-white shadow-sm hover:bg-neutral-50 md:-left-2"
        >
          <ChevronLeftIcon className="size-4" />
        </button>
        <div
          ref={scroller}
          className="flex gap-3 overflow-x-auto scroll-smooth px-8 py-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((cat, i) => {
            const Icon = ICONS[i % ICONS.length]!
            return (
              <a
                key={cat}
                href={`#cat-${encodeURIComponent(cat)}`}
                className="flex min-w-[7.5rem] flex-col items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-3 text-center shadow-sm transition hover:border-[var(--store-accent)]/40 hover:shadow"
              >
                <span className="flex size-10 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
                  <Icon className="size-5" />
                </span>
                <span className="line-clamp-2 text-[11px] font-medium leading-tight text-neutral-800">
                  {cat}
                </span>
              </a>
            )
          })}
        </div>
        <button
          type="button"
          aria-label="Geser kanan"
          onClick={() => scrollBy(1)}
          className="absolute top-1/2 -right-1 z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full border border-neutral-200 bg-white shadow-sm hover:bg-neutral-50 md:-right-2"
        >
          <ChevronRightIcon className="size-4" />
        </button>
      </div>
    </section>
  )
}
