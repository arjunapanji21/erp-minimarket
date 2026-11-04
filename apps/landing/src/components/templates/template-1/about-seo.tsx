import type { PublicSiteData } from "@/lib/public-site"

/** Blok teks SEO / tentang toko — pola konten bawah Alfagift. */
export function AboutSeo({ site }: { site: PublicSiteData }) {
  const name = site.config.storeName || "Toko"
  return (
    <section className="bg-neutral-50">
      <div className="mx-auto max-w-6xl space-y-8 px-4 py-10 text-neutral-700 md:px-6 md:py-12">
        <div>
          <h2 className="text-lg font-bold text-neutral-900 md:text-xl">
            {name}, toko belanja kebutuhan harian
          </h2>
          <p className="mt-3 text-sm leading-relaxed">
            {site.config.tagline
              ? site.config.tagline
              : `${name} menghadirkan kemudahan melihat katalog produk sebelum
                berkunjung ke outlet. Informasi harga dan status stok mengikuti
                publikasi dari sistem kasir toko.`}
          </p>
        </div>
        <div>
          <h3 className="text-base font-bold text-neutral-900">Cara belanja</h3>
          <p className="mt-2 text-sm leading-relaxed">
            Jelajahi kategori dan produk rekomendasi di halaman ini, lalu datang
            ke toko atau hubungi outlet untuk pemesanan. Transaksi penjualan
            dilakukan melalui kasir resmi — website ini bersifat informasi publik.
          </p>
        </div>
        <div>
          <h3 className="text-base font-bold text-neutral-900">Stok &amp; harga</h3>
          <p className="mt-2 text-sm leading-relaxed">
            Data diperbarui saat pemilik toko melakukan publikasi cloud. Status
            &quot;menipis&quot; atau &quot;habis&quot; membantu Anda merencanakan belanja
            sebelum ke outlet.
          </p>
        </div>
      </div>
    </section>
  )
}
