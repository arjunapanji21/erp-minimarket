"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  InfoIcon,
  MessageCircleIcon,
  MinusIcon,
  PackageIcon,
  PlusIcon,
  ShoppingBasketIcon,
  Trash2Icon,
} from "lucide-react"
import {
  CART_STORAGE_KEY,
  type CartItem,
  type CartState,
  loadCart,
  saveCart,
  toWhatsAppDigits,
} from "@/lib/cart-store"
import { formatPrice } from "./format"

type Props = {
  storeName: string
  phone?: string
}

function empty(): CartState {
  return { items: [], updatedAt: new Date().toISOString() }
}

export function CartPage({ storeName, phone }: Props) {
  const [cart, setCart] = useState<CartState>(empty)

  useEffect(() => {
    const sync = () => setCart(loadCart())
    sync()
    window.addEventListener("landing-cart-changed", sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener("landing-cart-changed", sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  function removeItem(id: string) {
    const next = {
      items: cart.items.filter((i) => i.id !== id),
      updatedAt: new Date().toISOString(),
    }
    saveCart(next)
    setCart(next)
  }

  function clearCart() {
    const next = empty()
    try {
      localStorage.removeItem(CART_STORAGE_KEY)
    } catch {
      /* ignore */
    }
    saveCart(next)
    setCart(next)
  }

  function setQty(id: string, qty: number) {
    const nextQty = Math.max(1, Math.min(99, Math.floor(qty) || 1))
    const next: CartState = {
      items: cart.items.map((i) =>
        i.id === id ? { ...i, qty: nextQty } : i,
      ),
      updatedAt: new Date().toISOString(),
    }
    saveCart(next)
    setCart(next)
  }

  function bumpQty(id: string, delta: number) {
    const item = cart.items.find((i) => i.id === id)
    if (!item) return
    setQty(id, item.qty + delta)
  }

  const estimateTotal = useMemo(() => {
    let sum = 0
    let priced = 0
    for (const item of cart.items) {
      if (typeof item.price === "number" && Number.isFinite(item.price)) {
        sum += item.price * item.qty
        priced += 1
      }
    }
    return { sum, priced, allPriced: priced === cart.items.length && cart.items.length > 0 }
  }, [cart.items])

  const waUrl = buildWhatsAppCartUrl(phone, storeName, cart.items, estimateTotal.sum)

  return (
    <main className="mx-auto max-w-3xl px-4 py-5 md:px-6 md:py-8">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Keranjang</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Susun daftar belanja Anda, lalu hubungi {storeName} lewat WhatsApp
            untuk konfirmasi.
          </p>
        </div>
        {cart.items.length > 0 ? (
          <button
            type="button"
            onClick={clearCart}
            className="shrink-0 text-sm font-medium text-neutral-500 hover:text-[var(--store-accent)]"
          >
            Kosongkan
          </button>
        ) : null}
      </div>

      <div className="mb-5 flex gap-2.5 rounded-xl border border-neutral-200 bg-neutral-50 px-3.5 py-3 text-sm text-neutral-700">
        <InfoIcon className="mt-0.5 size-4 shrink-0 text-[var(--store-accent)]" />
        <div className="space-y-1 leading-relaxed">
          <p>
            Gunakan keranjang ini untuk menyusun daftar belanja dan melihat
            perkiraan total. Angka di sini mengikuti harga katalog website —
            harga yang berlaku adalah yang tercatat di kasir saat transaksi,
            karena katalog daring bisa belum sempat diperbarui.
          </p>
          <p className="text-neutral-600">
            Setelah daftar siap, kirim lewat WhatsApp agar tim kami bisa
            mengecek ketersediaan dan membantu menyiapkan pesanan Anda — atau
            tanyakan kembali jika perlu follow-up.
          </p>
        </div>
      </div>

      {cart.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-neutral-200 bg-white px-6 py-16 text-center">
          <ShoppingBasketIcon className="mx-auto size-10 text-neutral-300" />
          <p className="mt-3 font-medium text-neutral-800">Keranjang masih kosong</p>
          <p className="mt-1 text-sm text-neutral-500">
            Tambahkan produk dari katalog, atur jumlah, lalu kirim daftar via
            WhatsApp.
          </p>
          <Link
            href="/produk"
            className="mt-5 inline-flex h-10 items-center justify-center rounded-md bg-[var(--store-accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--store-accent-dark)]"
          >
            Jelajahi produk
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {cart.items.map((item) => {
            const line =
              typeof item.price === "number" && Number.isFinite(item.price)
                ? item.price * item.qty
                : null
            return (
              <li
                key={item.id}
                className="flex gap-3 rounded-xl border border-neutral-200 bg-white p-3 shadow-sm"
              >
                <div className="relative size-20 shrink-0 overflow-hidden rounded-lg bg-neutral-50">
                  {item.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.imageUrl}
                      alt=""
                      className="size-full object-contain p-1.5"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center text-neutral-300">
                      <PackageIcon className="size-6" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={`/produk/${encodeURIComponent(item.id)}`}
                      className="line-clamp-2 text-sm font-semibold text-neutral-900 hover:text-[var(--store-accent)]"
                    >
                      {item.name}
                    </Link>
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-neutral-50 hover:text-red-600"
                      aria-label={`Hapus ${item.name}`}
                    >
                      <Trash2Icon className="size-4" />
                    </button>
                  </div>
                  <p className="mt-0.5 text-sm font-medium text-[var(--store-accent)]">
                    {formatPrice(item.price) || "Harga dikonfirmasi di toko"}
                    <span className="ml-1.5 text-xs font-normal text-neutral-400">
                      harga katalog
                    </span>
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center overflow-hidden rounded-md border border-neutral-200">
                      <button
                        type="button"
                        onClick={() => bumpQty(item.id, -1)}
                        disabled={item.qty <= 1}
                        className="inline-flex size-8 items-center justify-center text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label="Kurangi jumlah"
                      >
                        <MinusIcon className="size-3.5" />
                      </button>
                      <label className="sr-only" htmlFor={`qty-${item.id}`}>
                        Jumlah
                      </label>
                      <input
                        id={`qty-${item.id}`}
                        type="number"
                        min={1}
                        max={99}
                        value={item.qty}
                        onChange={(e) => setQty(item.id, Number(e.target.value))}
                        className="h-8 w-11 border-x border-neutral-200 bg-white text-center text-sm font-medium tabular-nums outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => bumpQty(item.id, 1)}
                        disabled={item.qty >= 99}
                        className="inline-flex size-8 items-center justify-center text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label="Tambah jumlah"
                      >
                        <PlusIcon className="size-3.5" />
                      </button>
                    </div>
                    {line != null ? (
                      <p className="text-sm font-semibold tabular-nums text-neutral-800">
                        {formatPrice(line)}
                      </p>
                    ) : null}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {cart.items.length > 0 ? (
        <div className="mt-6 space-y-3">
          <div className="rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-neutral-800">
                  Perkiraan total
                </p>
                <p className="text-xs text-neutral-500">
                  Acuan katalog website · harga berlaku mengikuti kasir
                </p>
              </div>
              <p className="text-right text-lg font-bold tabular-nums text-neutral-900">
                {estimateTotal.priced > 0
                  ? formatPrice(estimateTotal.sum)
                  : "—"}
              </p>
            </div>
            {!estimateTotal.allPriced && estimateTotal.priced > 0 ? (
              <p className="mt-1.5 text-xs text-neutral-500">
                Ada item tanpa harga katalog; tim kami akan bantu konfirmasi
                saat Anda menghubungi via WhatsApp.
              </p>
            ) : null}
          </div>

          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-md bg-[#25D366] text-sm font-semibold text-white shadow-sm hover:bg-[#128C7E]"
            >
              <MessageCircleIcon className="size-4" />
              Pesan via WhatsApp
            </a>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                disabled
                className="inline-flex h-12 w-full cursor-not-allowed items-center justify-center gap-2 rounded-md bg-[#25D366]/40 text-sm font-semibold text-white"
              >
                <MessageCircleIcon className="size-4" />
                Pesan via WhatsApp
              </button>
              <p className="text-center text-xs text-neutral-500">
                Nomor WhatsApp toko belum dipublikasikan. Minta owner mengisi
                telepon perusahaan lalu publish ulang katalog.
              </p>
            </div>
          )}

          <p className="text-center text-xs leading-relaxed text-neutral-500">
            Kirim daftar belanja Anda agar kami bisa membantu mengecek stok dan
            menyiapkan pesanan. Anda juga bisa follow-up kapan saja lewat
            WhatsApp yang sama.
          </p>

          <Link
            href="/produk"
            className="inline-flex h-11 w-full items-center justify-center rounded-md border border-neutral-200 bg-white text-sm font-medium text-neutral-800 hover:bg-neutral-50"
          >
            Lanjut belanja
          </Link>
        </div>
      ) : null}
    </main>
  )
}

function buildWhatsAppCartUrl(
  phone: string | undefined,
  storeName: string,
  items: CartItem[],
  estimateTotal: number,
): string | null {
  if (!phone?.trim() || items.length === 0) return null
  const digits = toWhatsAppDigits(phone.trim())
  if (!digits) return null

  const lines = items.map((i) => {
    const unit =
      typeof i.price === "number"
        ? `Rp ${Math.round(i.price).toLocaleString("id-ID")}`
        : "harga kasir"
    const line =
      typeof i.price === "number"
        ? `Rp ${Math.round(i.price * i.qty).toLocaleString("id-ID")}`
        : "—"
    return `• ${i.name}\n  ${i.qty} × ${unit} = ${line}`
  })

  const totalLabel =
    estimateTotal > 0
      ? `Rp ${Math.round(estimateTotal).toLocaleString("id-ID")}`
      : "akan dikonfirmasi"

  const text = [
    `Halo ${storeName},`,
    ``,
    `Berikut daftar belanja saya dari katalog:`,
    ``,
    ...lines,
    ``,
    `Perkiraan total: ${totalLabel}`,
    ``,
    `Mohon bantu cek ketersediaan dan konfirmasi ya. Terima kasih.`,
  ].join("\n")

  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}
