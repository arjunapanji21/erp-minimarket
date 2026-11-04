import type { Metadata } from "next"
import { PromoPage } from "@/components/templates/template-1/promo-page"
import { StorefrontShell } from "@/components/templates/template-1/storefront-shell"
import { getPublicSite } from "@/lib/public-site"

export const dynamic = "force-dynamic"

export async function generateMetadata(): Promise<Metadata> {
  const site = await getPublicSite()
  const name = site.config.storeName || "Toko"
  const count = site.promos?.length ?? 0
  return {
    title: `Promo — ${name}`,
    description:
      count > 0
        ? `${count} promo & penawaran di ${name}`
        : `Promo & penawaran ${name}`,
  }
}

export default async function PromoRoute() {
  const site = await getPublicSite()
  return (
    <StorefrontShell site={site}>
      <PromoPage site={site} />
    </StorefrontShell>
  )
}
