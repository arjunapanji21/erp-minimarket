"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ShoppingBasketIcon } from "lucide-react"
import { cartCount, loadCart } from "@/lib/cart-store"

export function CartBadge() {
  const [count, setCount] = useState(0)

  useEffect(() => {
    const sync = () => setCount(cartCount(loadCart()))
    sync()
    window.addEventListener("landing-cart-changed", sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener("landing-cart-changed", sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  return (
    <Link
      href="/keranjang"
      className="relative hidden rounded-md p-2 text-neutral-600 hover:bg-neutral-50 sm:inline-flex"
      aria-label={`Keranjang (${count} item)`}
      title="Daftar belanja — ambil di toko"
    >
      <ShoppingBasketIcon className="size-5" />
      {count > 0 ? (
        <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--store-accent)] px-1 text-[10px] font-bold text-white">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  )
}
