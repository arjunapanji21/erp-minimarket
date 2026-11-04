import Link from "next/link"
import { ChevronDownIcon } from "lucide-react"
import type { PublicProduct } from "@/lib/public-site"
import { ProductCard } from "./product-card"

type Props = {
  id?: string
  title: string
  products: PublicProduct[]
  emptyHint?: string
}

/** Section produk + heading + grid — pola “Produk Rekomendasi / Terbaru”. */
export function ProductSection({ id, title, products, emptyHint }: Props) {
  return (
    <section id={id} className="mx-auto max-w-6xl scroll-mt-28 px-4 py-5 md:px-6">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="text-lg font-bold text-neutral-900 md:text-xl">{title}</h2>
        <Link
          href="/produk"
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--store-accent)] hover:underline"
        >
          Lihat Selengkapnya
          <ChevronDownIcon className="size-3.5" />
        </Link>
      </div>

      {products.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-200 bg-white px-4 py-10 text-center text-sm text-neutral-500">
          {emptyHint || "Belum ada produk dipublikasikan dari toko."}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  )
}
