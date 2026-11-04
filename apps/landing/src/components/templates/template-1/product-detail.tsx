import Link from "next/link"
import { PackageIcon, Share2Icon } from "lucide-react"
import type { PublicProduct, PublicSiteData } from "@/lib/public-site"
import { formatPrice, STOCK_LABEL } from "./format"
import { ProductActions } from "./product-actions"
import { ProductCard } from "./product-card"

function stockTone(status: PublicProduct["stockStatus"]) {
  if (status === "out") return "bg-neutral-100 text-neutral-700 ring-neutral-200"
  if (status === "low") return "bg-amber-50 text-amber-800 ring-amber-200"
  return "bg-emerald-50 text-emerald-800 ring-emerald-200"
}

type Props = {
  site: PublicSiteData
  product: PublicProduct
  related: PublicProduct[]
  whatsappFallback?: string
}

/** Halaman detail produk — pola grocery (gambar besar + info + terkait). */
export function ProductDetail({ site, product, related, whatsappFallback }: Props) {
  const price = formatPrice(product.price)
  const out = product.stockStatus === "out"
  const storeName = site.config.storeName || "Toko"

  return (
    <main className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8">
      <nav className="mb-4 flex flex-wrap items-center gap-2 text-sm text-neutral-500">
        <Link href="/" className="hover:text-[var(--store-accent)]">
          Beranda
        </Link>
        <span aria-hidden>/</span>
        <Link href="/produk" className="hover:text-[var(--store-accent)]">
          Produk
        </Link>
        {product.category ? (
          <>
            <span aria-hidden>/</span>
            <Link
              href={`/produk?q=${encodeURIComponent(product.category)}`}
              className="hover:text-[var(--store-accent)]"
            >
              {product.category}
            </Link>
          </>
        ) : null}
        <span aria-hidden>/</span>
        <span className="truncate text-neutral-800">{product.name}</span>
      </nav>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm">
          <div className="relative aspect-square bg-neutral-50 sm:aspect-[4/3]">
            {product.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={product.imageUrl}
                alt={product.name}
                className="absolute inset-0 size-full object-contain p-6 sm:p-10"
              />
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-neutral-400">
                <PackageIcon className="size-12 opacity-40" />
                <p className="text-sm">Tidak ada gambar produk</p>
              </div>
            )}
            {product.stockStatus !== "available" ? (
              <span
                className={`absolute top-4 left-4 rounded-md px-2.5 py-1 text-xs font-bold text-white ${
                  out ? "bg-neutral-800" : "bg-amber-500"
                }`}
              >
                {STOCK_LABEL[product.stockStatus]}
              </span>
            ) : null}
          </div>
        </section>

        <section className="flex flex-col rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm sm:p-7">
          {product.category ? (
            <p className="text-xs font-semibold tracking-wide text-[var(--store-accent)] uppercase">
              {product.category}
            </p>
          ) : null}
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-neutral-900 sm:text-3xl">
            {product.name}
          </h1>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            {price ? (
              <p className="text-3xl font-bold text-[var(--store-accent)]">{price}</p>
            ) : (
              <p className="text-lg font-medium text-neutral-500">Harga di kasir</p>
            )}
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${stockTone(product.stockStatus)}`}
            >
              {STOCK_LABEL[product.stockStatus]}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-neutral-600">
            Informasi katalog publik dari {storeName}. Stok dan harga mengikuti
            snapshot terakhir yang dipublikasikan dari sistem kasir toko.
          </p>

          <dl className="mt-5 grid gap-3 rounded-xl bg-neutral-50 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-neutral-500">Status stok</dt>
              <dd className="mt-0.5 font-medium text-neutral-900">
                {STOCK_LABEL[product.stockStatus]}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Kategori</dt>
              <dd className="mt-0.5 font-medium text-neutral-900">
                {product.category || "Umum"}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Kode / ID</dt>
              <dd className="mt-0.5 font-mono text-xs font-medium break-all text-neutral-800">
                {product.id}
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">Diperbarui</dt>
              <dd className="mt-0.5 font-medium text-neutral-900">
                {site.publishedAt
                  ? new Date(site.publishedAt).toLocaleString("id-ID")
                  : "—"}
              </dd>
            </div>
          </dl>

          <ProductActions
            product={product}
            storeName={storeName}
            address={site.config.address}
            phone={site.config.phone}
            whatsappFallback={whatsappFallback}
            out={out}
          />

          <p className="mt-4 flex items-center gap-1.5 text-xs text-neutral-400">
            <Share2Icon className="size-3.5" />
            Transaksi dilakukan di kasir outlet — website ini katalog publik.
          </p>
        </section>
      </div>

      {related.length > 0 ? (
        <section className="mt-10">
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 className="text-lg font-bold text-neutral-900">Produk terkait</h2>
            <Link
              href={
                product.category
                  ? `/produk?q=${encodeURIComponent(product.category)}`
                  : "/produk"
              }
              className="text-sm font-medium text-[var(--store-accent)] hover:underline"
            >
              Lihat semua
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      ) : null}
    </main>
  )
}
