import { Template1Landing } from "@/components/templates/template-1"
import { getPublicSite } from "@/lib/public-site"

/**
 * Template publik terkunci vendor (ADR-007): template-1 = pola grocery
 * storefront (struktur layout referensi e-commerce ritel).
 */
export default async function Page() {
  const site = await getPublicSite()
  return <Template1Landing site={site} />
}
