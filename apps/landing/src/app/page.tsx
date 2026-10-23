import { Template1Landing } from "@/components/templates/template-1"
import { Template2Landing } from "@/components/templates/template-2"
import { getPublicSite } from "@/lib/public-site"

/**
 * Template dipilih di SERVER dari proyeksi publik (domain → templateId
 * terkunci per klien, ADR-007). Tidak ada pemilih template di sisi klien;
 * route /template-1 & /template-2 hanya untuk demo internal.
 */
const TEMPLATE_REGISTRY = {
  "template-1": Template1Landing,
  "template-2": Template2Landing,
} as const

export default async function Page() {
  const site = await getPublicSite()
  const Template =
    TEMPLATE_REGISTRY[site.config.templateId as keyof typeof TEMPLATE_REGISTRY] ??
    Template1Landing
  return <Template />
}
