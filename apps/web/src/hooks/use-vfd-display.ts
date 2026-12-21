import * as React from "react"
import {
  loadVfdSettings,
  showVfd,
  vfdIdleFrame,
  vfdItemFrame,
  vfdPaymentFrame,
  vfdThanksFrame,
  vfdTotalFrame,
} from "@/lib/vfd-display"

const ROTATE_MS = 2500
const THANKS_MS = 3000

export interface VfdCartLine {
  /** Kunci unik baris keranjang (produk + satuan). */
  key: string
  name: string
  unitPrice: number
  quantity: number
}

interface Options {
  cart: readonly VfdCartLine[]
  total: number
  /** Dialog pembayaran sedang terbuka. */
  paymentOpen: boolean
  /** Transaksi baru saja selesai. */
  saleDone: boolean
  storeName: string
}

/**
 * Menggerakkan layar VFD pelanggan dari state kasir (hanya membaca; tidak
 * mengubah keranjang/total/pembayaran). Tidak berbuat apa pun bila VFD nonaktif.
 * Rotasi barang↔total memakai satu timer yang dibersihkan saat unmount atau
 * saat mode berganti (mis. keranjang kosong).
 */
export function useVfdDisplay({ cart, total, paymentOpen, saleDone, storeName }: Options): void {
  // Dibaca sekali saat halaman kasir dibuka (pengaturan per perangkat).
  const [enabled] = React.useState(() => loadVfdSettings().enabled)
  const [focus, setFocus] = React.useState<{ name: string; unitPrice: number } | null>(null)
  const [phase, setPhase] = React.useState<"item" | "total">("item")
  const [thanks, setThanks] = React.useState(false)
  const [prevCart, setPrevCart] = React.useState(cart)
  const [prevSaleDone, setPrevSaleDone] = React.useState(saleDone)

  // Barang yang baru ditambah/di-scan = baris yang jumlahnya naik (disesuaikan
  // saat render, bukan di effect, agar tidak memicu render berantai).
  if (cart !== prevCart) {
    setPrevCart(cart)
    if (enabled) {
      const before = new Map(prevCart.map((line) => [line.key, line.quantity]))
      let added: VfdCartLine | null = null
      for (const line of cart) {
        if (line.quantity > (before.get(line.key) ?? 0)) added = line
      }
      if (added) {
        setFocus({ name: added.name, unitPrice: added.unitPrice })
        setPhase("item")
      } else if (cart.length === 0) {
        setFocus(null)
      }
    }
  }

  // Transaksi selesai → "TERIMA KASIH" 3 detik.
  if (saleDone !== prevSaleDone) {
    setPrevSaleDone(saleDone)
    if (enabled && saleDone) setThanks(true)
  }

  const mode: "payment" | "cart" | "thanks" | "idle" = paymentOpen
    ? "payment"
    : cart.length > 0
      ? "cart"
      : thanks
        ? "thanks"
        : "idle"

  // Satu timer: rotasi barang/total saat mode "cart", atau akhir "terima kasih".
  React.useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    if (mode === "cart") {
      timer = setTimeout(() => setPhase((p) => (p === "item" ? "total" : "item")), ROTATE_MS)
    } else if (mode === "thanks") {
      timer = setTimeout(() => setThanks(false), THANKS_MS)
    }
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [enabled, mode, phase])

  // Isi layar mengikuti mode (total dibaca terbaru tanpa memulai ulang timer).
  React.useEffect(() => {
    if (!enabled) return
    if (mode === "payment") void showVfd(vfdPaymentFrame(total))
    else if (mode === "thanks") void showVfd(vfdThanksFrame())
    else if (mode === "cart") {
      if (phase === "item" && focus) void showVfd(vfdItemFrame(focus.name, focus.unitPrice))
      else void showVfd(vfdTotalFrame(total))
    } else void showVfd(vfdIdleFrame(storeName))
  }, [enabled, mode, phase, focus, total, storeName])
}
