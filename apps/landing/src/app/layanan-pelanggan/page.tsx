import type { Metadata } from "next"
import { CustomerServicePage } from "@/components/templates/template-1/customer-service-page"
import { StorefrontShell } from "@/components/templates/template-1/storefront-shell"
import { getPublicSite } from "@/lib/public-site"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const site = await getPublicSite()
  const name = site.config.storeName || "Toko"
  return {
    title: `Layanan Pelanggan — ${name}`,
    description: `Kontak bisnis ${name}: telepon, WhatsApp, email, dan alamat toko.`,
  }
}

export default async function LayananPelangganRoute() {
  const site = await getPublicSite()
  return (
    <StorefrontShell site={site}>
      <CustomerServicePage
        site={site}
        whatsappFallback={process.env.PUBLIC_STORE_WHATSAPP}
      />
    </StorefrontShell>
  )
}
