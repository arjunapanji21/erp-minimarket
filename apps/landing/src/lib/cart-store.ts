/**
 * Keranjang katalog publik (localStorage) — inquiry / wishlist belanja di toko,
 * bukan checkout online.
 */

export const CART_STORAGE_KEY = "starter.landing.cart"

export type CartItem = {
  id: string
  name: string
  price?: number
  imageUrl?: string
  qty: number
}

export type CartState = { items: CartItem[]; updatedAt: string }

function emptyCart(): CartState {
  return { items: [], updatedAt: new Date().toISOString() }
}

export function loadCart(): CartState {
  if (typeof window === "undefined") return emptyCart()
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY)
    if (!raw) return emptyCart()
    const parsed = JSON.parse(raw) as CartState
    if (!parsed || !Array.isArray(parsed.items)) return emptyCart()
    return parsed
  } catch {
    return emptyCart()
  }
}

export function saveCart(cart: CartState): void {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart))
    window.dispatchEvent(new Event("landing-cart-changed"))
  } catch {
    /* ignore */
  }
}

export function addToCart(
  product: { id: string; name: string; price?: number; imageUrl?: string },
  qty = 1,
): CartState {
  const cart = loadCart()
  const existing = cart.items.find((i) => i.id === product.id)
  if (existing) {
    existing.qty += qty
  } else {
    cart.items.push({
      id: product.id,
      name: product.name,
      price: product.price,
      imageUrl: product.imageUrl,
      qty,
    })
  }
  cart.updatedAt = new Date().toISOString()
  saveCart(cart)
  return cart
}

export function cartCount(cart: CartState = loadCart()): number {
  return cart.items.reduce((n, i) => n + i.qty, 0)
}

/** Normalisasi nomor WA Indonesia → digits only dengan kode negara 62. */
export function toWhatsAppDigits(phone: string): string | null {
  const digits = phone.replace(/\D/g, "")
  if (!digits) return null
  if (digits.startsWith("62")) return digits
  if (digits.startsWith("0")) return `62${digits.slice(1)}`
  return digits
}

export function googleMapsSearchUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}

export function whatsAppProductUrl(
  phone: string,
  product: { name: string; id: string; price?: number },
  storeName: string,
): string | null {
  const digits = toWhatsAppDigits(phone)
  if (!digits) return null
  const price =
    typeof product.price === "number"
      ? `Rp ${Math.round(product.price).toLocaleString("id-ID")}`
      : "harga di kasir"
  const text = [
    `Halo ${storeName},`,
    `Saya ingin menanyakan ketersediaan produk berikut:`,
    `• ${product.name}`,
    `• Kode: ${product.id}`,
    `• Harga katalog: ${price}`,
    ``,
    `Mohon bantu cek stok dan konfirmasi ya. Terima kasih.`,
  ].join("\n")
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}
