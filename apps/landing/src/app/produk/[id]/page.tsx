import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ProductDetail } from "@/components/templates/template-1/product-detail"
import { StorefrontShell } from "@/components/templates/template-1/storefront-shell"
import { getPublicProduct } from "@/lib/public-site"

export const dynamic = "force-dynamic"

type PageProps = {
  params: Promise<{ id: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params
  const found = await getPublicProduct(id)
  if (!found) {
    return { title: "Produk tidak ditemukan" }
  }
  const { site, product } = found
  return {
    title: `${product.name} — ${site.config.storeName}`,
    description: product.category
      ? `${product.name} · ${product.category} di ${site.config.storeName}`
      : `${product.name} di ${site.config.storeName}`,
  }
}

export default async function ProductDetailPage({ params }: PageProps) {
  const { id } = await params
  const found = await getPublicProduct(id)
  if (!found) notFound()

  const { site, product } = found
  const related = site.products
    .filter(
      (p) =>
        p.id !== product.id &&
        (product.category
          ? p.category === product.category
          : true),
    )
    .slice(0, 6)

  // Jika kategori sama kurang dari 6, isi dari produk lain.
  if (related.length < 6) {
    const ids = new Set([product.id, ...related.map((p) => p.id)])
    for (const p of site.products) {
      if (ids.has(p.id)) continue
      related.push(p)
      ids.add(p.id)
      if (related.length >= 6) break
    }
  }

  return (
    <StorefrontShell site={site}>
      <ProductDetail
        site={site}
        product={product}
        related={related}
        whatsappFallback={process.env.PUBLIC_STORE_WHATSAPP}
      />
    </StorefrontShell>
  )
}
