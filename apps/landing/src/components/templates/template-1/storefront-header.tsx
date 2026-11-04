"use client"

import { useMemo, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import {
  ChevronDownIcon,
  LayoutGridIcon,
  MapPinIcon,
  SearchIcon,
} from "lucide-react"
import type { PublicSiteData } from "@/lib/public-site"
import { DASHBOARD_LOGIN_URL } from "@/lib/site"
import { CartBadge } from "./cart-badge"

type Props = {
  site: PublicSiteData
  categories: string[]
}

/** Pola header Alfagift: utility bar + logo / kategori / search / auth. */
export function StorefrontHeader({ site, categories }: Props) {
  const [query, setQuery] = useState("")
  const [catOpen, setCatOpen] = useState(false)
  const storeName = site.config.storeName || "Toko"
  const locationHint = site.config.address?.split(",")[0]?.trim() || "Outlet utama"

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return site.products
      .filter((p) => p.name.toLowerCase().includes(q))
      .slice(0, 6)
  }, [query, site.products])

  return (
    <header className="sticky top-0 z-40 border-b border-neutral-200 bg-white shadow-sm">
      <div className="border-b border-neutral-100 bg-neutral-50 text-[11px] text-neutral-600">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-1.5 md:px-6">
          <p className="flex min-w-0 items-center gap-1.5 truncate">
            <MapPinIcon className="size-3.5 shrink-0 text-[var(--store-accent)]" />
            <span className="truncate">
              <span className="font-semibold text-neutral-800">{locationHint}</span>
              {site.config.phone ? (
                <span className="hidden sm:inline"> · {site.config.phone}</span>
              ) : null}
            </span>
          </p>
          <div className="hidden items-center gap-4 sm:flex">
            <Link href="/layanan-pelanggan" className="hover:text-[var(--store-accent)]">
              Layanan Pelanggan
            </Link>
            <a href="#tentang" className="hover:text-[var(--store-accent)]">
              Jelajahi Toko
            </a>
          </div>
        </div>
      </div>

      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 md:gap-4 md:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          {site.config.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={site.config.logoUrl}
              alt=""
              className="size-9 rounded-md object-contain"
            />
          ) : (
            <Image
              src="/logo.png"
              alt=""
              width={36}
              height={36}
              className="size-9 rounded-md"
            />
          )}
          <span className="hidden max-w-[9rem] truncate text-sm font-bold text-neutral-900 sm:inline md:max-w-[12rem]">
            {storeName}
          </span>
        </Link>

        <div className="relative hidden md:block">
          <button
            type="button"
            onClick={() => setCatOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm font-medium text-neutral-800 hover:border-[var(--store-accent)]"
          >
            <LayoutGridIcon className="size-4 text-[var(--store-accent)]" />
            Kategori
            <ChevronDownIcon className="size-3.5 opacity-60" />
          </button>
          {catOpen ? (
            <div className="absolute left-0 top-full z-50 mt-1 max-h-72 w-64 overflow-auto rounded-lg border border-neutral-200 bg-white py-2 shadow-lg">
              {categories.length === 0 ? (
                <p className="px-3 py-2 text-sm text-neutral-500">Belum ada kategori</p>
              ) : (
                categories.map((cat) => (
                  <a
                    key={cat}
                    href={`#cat-${encodeURIComponent(cat)}`}
                    className="block px-3 py-2 text-sm hover:bg-neutral-50 hover:text-[var(--store-accent)]"
                    onClick={() => setCatOpen(false)}
                  >
                    {cat}
                  </a>
                ))
              )}
            </div>
          ) : null}
        </div>

        <div className="relative min-w-0 flex-1">
          <form
            action="/produk"
            method="get"
            className="flex overflow-hidden rounded-md border border-neutral-200 bg-neutral-50 focus-within:border-[var(--store-accent)] focus-within:ring-1 focus-within:ring-[var(--store-accent)]/30"
          >
            <input
              name="q"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Temukan produk favoritmu disini"
              className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm outline-none placeholder:text-neutral-400"
              autoComplete="off"
            />
            <button
              type="submit"
              className="flex items-center justify-center bg-[var(--store-accent)] px-3.5 text-white hover:bg-[var(--store-accent-dark)]"
              aria-label="Cari"
            >
              <SearchIcon className="size-4" />
            </button>
          </form>
          {filtered.length > 0 ? (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-lg">
              {filtered.map((p) => (
                <Link
                  key={p.id}
                  href={`/produk/${encodeURIComponent(p.id)}`}
                  className="block truncate px-3 py-2 text-sm hover:bg-neutral-50"
                  onClick={() => setQuery("")}
                >
                  {p.name}
                </Link>
              ))}
            </div>
          ) : null}
        </div>

        <Link
          href="/promo"
          className="hidden text-sm font-medium text-neutral-700 hover:text-[var(--store-accent)] lg:inline"
        >
          Promo
        </Link>
        <span
          className="hidden text-neutral-300 lg:inline"
          aria-hidden
        >
          |
        </span>
        <CartBadge />

        <div className="flex items-center gap-1 text-sm font-medium">
          <Link
            href={DASHBOARD_LOGIN_URL}
            className="rounded-md px-2 py-1.5 text-neutral-700 hover:text-[var(--store-accent)]"
          >
            Masuk
          </Link>
        </div>
      </div>
    </header>
  )
}
