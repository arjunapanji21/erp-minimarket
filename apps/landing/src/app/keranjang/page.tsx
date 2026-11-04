import type { Metadata } from "next"
import { CartPage } from "@/components/templates/template-1/cart-page"
import { StorefrontShell } from "@/components/templates/template-1/storefront-shell"
import { getPublicSite } from "@/lib/public-site"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const site = await getPublicSite()
  return {
    title: `Keranjang — ${site.config.storeName}`,
    description: `Daftar belanja katalog ${site.config.storeName}`,
  }
}

export default async function KeranjangRoute() {
  const site = await getPublicSite()
  const phone =
    site.config.phone?.trim() ||
    process.env.PUBLIC_STORE_WHATSAPP?.trim() ||
    undefined
  return (
    <StorefrontShell site={site}>
      <CartPage
        storeName={site.config.storeName || "Toko"}
        phone={phone}
      />
    </StorefrontShell>
  )
}
