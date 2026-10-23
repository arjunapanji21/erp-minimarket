import { getOwnerSummary, getPublicSite } from "@/lib/public-site"

/** Dashboard owner: read-only, tidak terindeks. Lapisan login/otorisasi
 *  adalah pekerjaan pengerasan berikutnya (lihat docs/architecture.md §17). */
export const metadata = {
  title: "Owner",
  robots: { index: false, follow: false },
}
export const dynamic = "force-dynamic"

export default async function OwnerPage() {
  const [summary, site] = await Promise.all([getOwnerSummary(), getPublicSite()])

  const cards: { label: string; value: string }[] = summary
    ? [
        { label: "Produk terpublikasi", value: String(summary.productCount) },
        { label: "Tersedia", value: String(summary.availableCount) },
        { label: "Stok menipis", value: String(summary.lowCount) },
        { label: "Habis", value: String(summary.outCount) },
      ]
    : []

  return (
    <main style={{ maxWidth: 880, margin: "0 auto", padding: "48px 20px", fontFamily: "system-ui, sans-serif" }}>
      <p style={{ color: "#666", fontSize: 13, margin: 0 }}>{site.config.storeName}</p>
      <h1 style={{ fontSize: 28, margin: "8px 0 4px" }}>Dashboard Owner</h1>
      <p style={{ color: "#888", fontSize: 12 }}>
        {summary?.publishedAt
          ? `Data per ${new Date(summary.publishedAt).toLocaleString("id-ID")} (snapshot terakhir dari toko)`
          : "Belum ada data terpublikasi dari toko."}
      </p>

      {!summary ? (
        <p style={{ color: "#666", marginTop: 24 }}>
          Ringkasan tidak tersedia. Pastikan relay publik aktif dan konfigurasi
          server website sudah terpasang.
        </p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 16, marginTop: 24 }}>
          {cards.map((card) => (
            <div key={card.label} style={{ border: "1px solid #e5e5e5", borderRadius: 12, padding: 16 }}>
              <p style={{ color: "#888", fontSize: 12, margin: "0 0 6px" }}>{card.label}</p>
              <p style={{ fontSize: 26, fontWeight: 700, margin: 0 }}>{card.value}</p>
            </div>
          ))}
        </div>
      )}

      <p style={{ color: "#888", fontSize: 12, marginTop: 32 }}>
        Halaman ini hanya untuk memantau. Pengelolaan operasional tetap di aplikasi
        toko; pengelolaan konten website ada di CMS.
      </p>
    </main>
  )
}
