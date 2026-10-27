import { formatIdr, getOwnerSummary, getPublicSite } from "@/lib/public-site"
import { BRAND_NAME } from "@/lib/site"

/** Dashboard owner: read-only, tidak terindeks.
 *  Auth: set OWNER_DASHBOARD_PASSWORD (Basic Auth via middleware).
 *  Produksi: OWNER_DASHBOARD_REQUIRE_AUTH=true jika password belum diisi → 401. */
export const metadata = {
  title: `Owner — ${BRAND_NAME}`,
  robots: { index: false, follow: false },
}
export const dynamic = "force-dynamic"

export default async function OwnerPage() {
  const [summary, site] = await Promise.all([getOwnerSummary(), getPublicSite()])

  const currency = summary?.currency ?? "IDR"
  const stockCards: { label: string; value: string }[] = summary
    ? [
        { label: "Produk terpublikasi", value: String(summary.productCount) },
        { label: "Tersedia", value: String(summary.availableCount) },
        { label: "Stok menipis", value: String(summary.lowCount) },
        { label: "Habis", value: String(summary.outCount) },
      ]
    : []

  const salesCards: { label: string; value: string }[] = summary
    ? [
        {
          label: "Omzet hari ini",
          value: formatIdr(Number(summary.revenueToday ?? 0), currency),
        },
        {
          label: "Transaksi hari ini",
          value: String(summary.transactionsToday ?? 0),
        },
        {
          label: "Void hari ini",
          value: String(summary.voidCountToday ?? 0),
        },
        {
          label: "Refund hari ini",
          value: String(summary.refundCountToday ?? 0),
        },
      ]
    : []

  return (
    <main
      style={{
        maxWidth: 960,
        margin: "0 auto",
        padding: "48px 20px",
        fontFamily: "system-ui, sans-serif",
        background: "linear-gradient(180deg, #f0fdfa 0%, #ffffff 40%)",
        minHeight: "100vh",
      }}
    >
      <p style={{ color: "#0f766e", fontSize: 13, margin: 0, fontWeight: 600 }}>
        {site.config.storeName || BRAND_NAME}
      </p>
      <h1 style={{ fontSize: 28, margin: "8px 0 4px", color: "#134e4a" }}>Dashboard Owner</h1>
      <p style={{ color: "#64748b", fontSize: 12 }}>
        {summary?.publishedAt
          ? `Data per ${new Date(summary.publishedAt).toLocaleString("id-ID")} (snapshot terakhir dari toko)`
          : "Belum ada data terpublikasi dari toko."}
      </p>

      {!summary ? (
        <p style={{ color: "#64748b", marginTop: 24 }}>
          Ringkasan tidak tersedia. Pastikan relay publik aktif dan konfigurasi
          server website sudah terpasang (`PUBLIC_OWNER_URL`).
        </p>
      ) : (
        <>
          <h2 style={{ fontSize: 16, margin: "32px 0 12px", color: "#134e4a" }}>Penjualan</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              gap: 16,
            }}
          >
            {salesCards.map((card) => (
              <div
                key={card.label}
                style={{
                  border: "1px solid #99f6e4",
                  borderRadius: 12,
                  padding: 16,
                  background: "#fff",
                }}
              >
                <p style={{ color: "#64748b", fontSize: 12, margin: "0 0 6px" }}>{card.label}</p>
                <p style={{ fontSize: 22, fontWeight: 700, margin: 0, color: "#0f766e" }}>
                  {card.value}
                </p>
              </div>
            ))}
          </div>

          <h2 style={{ fontSize: 16, margin: "32px 0 12px", color: "#134e4a" }}>Stok (publik)</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
              gap: 16,
            }}
          >
            {stockCards.map((card) => (
              <div
                key={card.label}
                style={{
                  border: "1px solid #e2e8f0",
                  borderRadius: 12,
                  padding: 16,
                  background: "#fff",
                }}
              >
                <p style={{ color: "#64748b", fontSize: 12, margin: "0 0 6px" }}>{card.label}</p>
                <p style={{ fontSize: 26, fontWeight: 700, margin: 0 }}>{card.value}</p>
              </div>
            ))}
          </div>
        </>
      )}

      <p style={{ color: "#94a3b8", fontSize: 12, marginTop: 32 }}>
        Halaman ini hanya untuk memantau. Pengelolaan operasional tetap di aplikasi
        desktop toko; konten website editorial ada di CMS (fase berikutnya).
      </p>
    </main>
  )
}
