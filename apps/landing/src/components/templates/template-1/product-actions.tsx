"use client"

import { useState } from "react"
import {
  CheckIcon,
  MapPinIcon,
  MessageCircleIcon,
  ShoppingBasketIcon,
} from "lucide-react"
import type { PublicProduct } from "@/lib/public-site"
import {
  addToCart,
  googleMapsSearchUrl,
  whatsAppProductUrl,
} from "@/lib/cart-store"

type Props = {
  product: PublicProduct
  storeName: string
  address?: string
  phone?: string
  /** Fallback WA jika phone publikasi kosong (env PUBLIC_STORE_WHATSAPP). */
  whatsappFallback?: string
  out: boolean
}

export function ProductActions({
  product,
  storeName,
  address,
  phone,
  whatsappFallback,
  out,
}: Props) {
  const [added, setAdded] = useState(false)
  const mapsUrl = address?.trim() ? googleMapsSearchUrl(address.trim()) : null
  const waPhone = phone?.trim() || whatsappFallback?.trim() || ""
  const waUrl = waPhone
    ? whatsAppProductUrl(waPhone, product, storeName)
    : null

  function onAddCart() {
    if (out) return
    addToCart(product)
    setAdded(true)
    window.setTimeout(() => setAdded(false), 1800)
  }

  return (
    <div className="mt-6 space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          disabled={out}
          onClick={onAddCart}
          className={`inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-md text-sm font-semibold transition ${
            out
              ? "cursor-not-allowed bg-neutral-200 text-neutral-500"
              : added
                ? "bg-emerald-600 text-white"
                : "bg-[var(--store-accent)] text-white hover:bg-[var(--store-accent-dark)]"
          }`}
        >
          {added ? (
            <>
              <CheckIcon className="size-4" />
              Ditambahkan
            </>
          ) : (
            <>
              <ShoppingBasketIcon className="size-4" />
              {out ? "Stok habis" : "Tambahkan ke keranjang"}
            </>
          )}
        </button>

        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-md border border-[#25D366]/40 bg-[#25D366]/10 px-4 text-sm font-semibold text-[#128C7E] hover:bg-[#25D366]/20"
          >
            <MessageCircleIcon className="size-4" />
            Tanya di WhatsApp
          </a>
        ) : (
          <span
            title="Nomor telepon toko belum diisi di publikasi cloud"
            className="inline-flex h-11 flex-1 cursor-not-allowed items-center justify-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-4 text-sm font-medium text-neutral-400"
          >
            <MessageCircleIcon className="size-4" />
            Tanya di WhatsApp
          </span>
        )}
      </div>

      {mapsUrl ? (
        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3 text-sm transition hover:border-[var(--store-accent)]/40 hover:bg-neutral-50"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--store-accent)]/10 text-[var(--store-accent)]">
            <MapPinIcon className="size-5" />
          </span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block font-semibold text-neutral-900">
              Buka di Google Maps
            </span>
            <span className="mt-0.5 block truncate text-neutral-600">{address}</span>
          </span>
          <span className="shrink-0 text-xs font-semibold text-[var(--store-accent)]">
            Petunjuk →
          </span>
        </a>
      ) : address || phone ? (
        <div className="flex gap-2 rounded-xl border border-dashed border-neutral-200 p-3 text-sm text-neutral-600">
          <MapPinIcon className="mt-0.5 size-4 shrink-0 text-[var(--store-accent)]" />
          <div>
            <p className="font-medium text-neutral-800">Lokasi toko</p>
            {address ? <p>{address}</p> : null}
            {phone ? <p className="mt-0.5">{phone}</p> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
