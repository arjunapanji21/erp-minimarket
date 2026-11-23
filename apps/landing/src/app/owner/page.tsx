import { OwnerDashboard } from "@/components/owner-dashboard"
import { getOwnerSite, getOwnerSummary } from "@/lib/public-site"
import { BRAND_NAME } from "@/lib/site"

/** Dashboard owner: read-only. Auth via /login (cookie), lihat middleware. */
export const metadata = {
  title: `Owner — ${BRAND_NAME}`,
  robots: { index: false, follow: false },
}
export const dynamic = "force-dynamic"

export default async function OwnerPage() {
  const [summary, { site }] = await Promise.all([getOwnerSummary(), getOwnerSite()])
  return <OwnerDashboard site={site} summary={summary} />
}
