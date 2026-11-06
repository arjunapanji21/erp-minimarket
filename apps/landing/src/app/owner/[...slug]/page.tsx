import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { OwnerModulePage } from "@/components/owner-module-page"
import { findOwnerNavItem } from "@/lib/owner-nav"
import { getOwnerDetail, getOwnerSummary, getPublicSite } from "@/lib/public-site"
import { BRAND_NAME } from "@/lib/site"

export const dynamic = "force-dynamic"

type PageProps = {
  params: Promise<{ slug: string[] }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  if (slug[0] === "pos") {
    return {
      title: `Owner — ${BRAND_NAME}`,
      robots: { index: false, follow: false },
    }
  }
  const site = await getPublicSite()
  const found = findOwnerNavItem(site, slug)
  const title = found?.item.title || slug.join(" / ")
  return {
    title: `${title} — Owner — ${site.config.storeName || BRAND_NAME}`,
    robots: { index: false, follow: false },
  }
}

export default async function OwnerModuleRoute({ params }: PageProps) {
  const { slug } = await params
  // Kasir (POS) tidak ada di owner cloud — redirect ke Ringkasan.
  if (slug[0] === "pos") redirect("/owner")

  const [site, summary, detail] = await Promise.all([
    getPublicSite(),
    getOwnerSummary(),
    getOwnerDetail(),
  ])
  const found = findOwnerNavItem(site, slug)
  if (!found) notFound()

  const publishedLabel = summary?.publishedAt
    ? `Data per ${new Date(summary.publishedAt).toLocaleString("id-ID")}`
    : site.publishedAt
      ? `Data per ${new Date(site.publishedAt).toLocaleString("id-ID")}`
      : "Belum ada snapshot dari toko"

  return (
    <OwnerModulePage
      site={site}
      publishedLabel={publishedLabel}
      groupLabel={found.group.label}
      title={found.item.title}
      slug={found.item.slug}
      detail={detail}
    />
  )
}
