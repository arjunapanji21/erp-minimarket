import type { PublicSiteData } from "@/lib/public-site"
import { storefrontThemeStyle } from "@/lib/storefront-theme"
import { AboutSeo } from "./about-seo"
import { BenefitsBand } from "./benefits-band"
import { CategoryRail } from "./category-rail"
import { HeroCarousel } from "./hero-carousel"
import { ProductSection } from "./product-section"
import { PromoStrip } from "./promo-strip"
import { StorefrontFooter } from "./storefront-footer"
import { StorefrontHeader } from "./storefront-header"

function uniqueCategories(site: PublicSiteData): string[] {
  const set = new Set<string>()
  for (const p of site.products) {
    const c = p.category?.trim()
    if (c) set.add(c)
  }
  return [...set].slice(0, 12)
}

/**
 * Template 1 — pola layout grocery e-commerce (referensi struktur Alfagift.id):
 * utility bar + header search, hero carousel, category rail, product grids,
 * promo strip, benefits band, SEO copy, multi-column footer.
 * Bukan klon merek; konten dari proyeksi publik toko.
 */
export function Template1Landing({ site }: { site: PublicSiteData }) {
  const categories = uniqueCategories(site)
  const storeName = site.config.storeName || "Toko"
  const recommended = site.products.slice(0, 12)
  const newest = [...site.products].slice(-12).reverse()

  return (
    <div
      className="min-h-svh bg-[#f7f7f7] text-neutral-900 antialiased"
      style={storefrontThemeStyle(site)}
      data-theme-color={site.config.theme?.themeColorId || "blue"}
    >
      <StorefrontHeader site={site} categories={categories} />
      <main>
        <HeroCarousel site={site} />
        <CategoryRail categories={categories} />
        <PromoStrip storeName={storeName} />
        <ProductSection
          id="rekomendasi"
          title="Produk Rekomendasi"
          products={recommended}
        />
        <ProductSection
          id="terbaru"
          title="Produk Terbaru"
          products={newest}
          emptyHint="Belum ada produk baru yang dipublikasikan."
        />
        {categories.slice(0, 3).map((cat) => {
          const items = site.products.filter((p) => p.category === cat).slice(0, 12)
          if (items.length === 0) return null
          return (
            <ProductSection
              key={cat}
              id={`cat-${encodeURIComponent(cat)}`}
              title={cat}
              products={items}
            />
          )
        })}
        <BenefitsBand storeName={storeName} />
        <AboutSeo site={site} />
      </main>
      <StorefrontFooter site={site} />
    </div>
  )
}
