import { getPublicSite, type PublicStockStatus } from "@/lib/public-site"

export const metadata = { title: "Produk" }

const STOCK_LABEL: Record<PublicStockStatus, string> = {
  available: "Tersedia",
  low: "Stok menipis",
  out: "Habis",
}

function formatPrice(value?: number): string {
  if (typeof value !== "number") return ""
  return `Rp ${Math.round(value).toLocaleString("id-ID")}`
}

export default async function ProdukPage() {
  const site = await getPublicSite()
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: "48px 20px", fontFamily: "system-ui, sans-serif" }}>
      <p style={{ color: "#666", fontSize: 13, margin: 0 }}>{site.config.storeName}</p>
      <h1 style={{ fontSize: 32, margin: "8px 0 4px" }}>Produk</h1>
      {site.publishedAt ? (
        <p style={{ color: "#888", fontSize: 12 }}>
          Terakhir diperbarui {new Date(site.publishedAt).toLocaleString("id-ID")}
        </p>
      ) : null}

      {site.products.length === 0 ? (
        <p style={{ color: "#666", marginTop: 32 }}>
          Belum ada produk yang dipublikasikan. Produk tampil di sini setelah pemilik
          menerbitkannya dari aplikasi operasional.
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
            gap: 16,
            marginTop: 24,
          }}
        >
          {site.products.map((product) => (
            <article key={product.id} style={{ border: "1px solid #e5e5e5", borderRadius: 12, overflow: "hidden" }}>
              {product.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.imageUrl} alt={product.name} style={{ width: "100%", height: 140, objectFit: "cover" }} />
              ) : null}
              <div style={{ padding: 12 }}>
                <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>{product.name}</h2>
                {product.category ? (
                  <p style={{ color: "#888", fontSize: 12, margin: "0 0 8px" }}>{product.category}</p>
                ) : null}
                <p style={{ fontWeight: 600, margin: "0 0 4px" }}>{formatPrice(product.price)}</p>
                <p style={{ fontSize: 12, color: product.stockStatus === "out" ? "#c00" : "#0a7", margin: 0 }}>
                  {STOCK_LABEL[product.stockStatus]}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  )
}
