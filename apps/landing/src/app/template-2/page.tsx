import type { Metadata } from "next"
import { BRAND_NAME } from "@/lib/site"
import { Template2Landing } from "@/components/templates/template-2"

export const metadata: Metadata = {
  title: `${BRAND_NAME} — Studio template`,
  description:
    "Studio-style landing for Tauri-Expo Kit — offline-first web, desktop, and mobile.",
}

export default function Template2Page() {
  return <Template2Landing />
}
