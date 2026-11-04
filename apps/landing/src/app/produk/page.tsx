import Link from "next/link"
import { ProductCard } from "@/components/templates/template-1"
import { StorefrontShell } from "@/components/templates/template-1/storefront-shell"
import { getPublicSite } from "@/lib/public-site"

export const metadata = { title: "Produk" }

export default async function ProdukPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>
}) {
  const site = await getPublicSite()
  const { q } = await searchParams
  const query = (q ?? "").trim().toLowerCase()

  const products = query
    ? site.products.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          (p.category ?? "").toLowerCase().includes(query),
      )
    : site.products

  return (
    <StorefrontShell site={site}>
      <main className="mx-auto max-w-6xl px-4 py-6 md:px-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs text-neutral-500">{site.config.storeName}</p>
            <h1 className="text-2xl font-bold tracking-tight">
              {query ? `Hasil: “${q}”` : "Semua Produk"}
            </h1>
            <p className="text-sm text-neutral-500">
              {products.length} produk
              {site.publishedAt
                ? ` · diperbarui ${new Date(site.publishedAt).toLocaleString("id-ID")}`
                : ""}
            </p>
          </div>
          <Link
            href="/"
            className="text-sm font-medium text-[var(--store-accent)] hover:underline"
          >
            ← Beranda
          </Link>
        </div>

        {products.length === 0 ? (
          <p className="rounded-xl border border-dashed border-neutral-200 bg-white px-4 py-12 text-center text-sm text-neutral-500">
            Tidak ada produk yang cocok.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        )}
      </main>
    </StorefrontShell>
  )
}
