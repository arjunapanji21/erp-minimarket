import type { DeploymentMode } from "./capabilities.ts"

/**
 * Berkas konfigurasi klien (Fase H — perkakas duplikasi).
 * Satu berkas `client.config.json` di root deployment adalah satu-satunya
 * tempat identitas & pilihan klien hidup (architecture.md §16, ADR-001/007).
 * Mengganti klien = mengganti berkas ini; tidak ada edit arsitektur.
 */

/** Pilihan backend sebagaimana disebut di checklist duplikasi §1. */
export type ClientBackendChoice = "gas" | "nest-sqlite" | "nest-postgres" | "memory"

export type SolutionProfileId = "erp" | "blank"

export type SeedProfileId = "demo" | "blank"

export interface ClientConfigFile {
  client: {
    /** Slug teknis: nama package & turunan identifier. Huruf kecil, angka, tanda hubung. */
    slug: string
    businessName: string
    legalName?: string
    /** Identifier aplikasi desktop, mis. "id.lunakeras.kopijaya". Diturunkan dari slug bila kosong. */
    appIdentifier?: string
    domain?: string
  }
  solutionProfile: SolutionProfileId
  deploymentMode: DeploymentMode
  backend: ClientBackendChoice
  publicSite: {
    enabled: boolean
    /** Terkunci per klien oleh vendor (ADR-007) — bukan pilihan owner. */
    templateId: PublicTemplateId
  }
  /** Modul domain aktif; modul di luar daftar tidak ikut deployment ini. */
  modules: string[]
  branding: {
    primaryColor?: string
    logoPath?: string
  }
  seedProfile: SeedProfileId
}

/** Whitelist template publik (selaras registry di apps/landing/src/app/page.tsx). */
export const PUBLIC_TEMPLATE_IDS = ["template-1", "template-2"] as const
export type PublicTemplateId = (typeof PUBLIC_TEMPLATE_IDS)[number]

/** Modul platform: selalu ada di setiap solusi, tidak bisa dimatikan. */
export const PLATFORM_MODULES = ["dashboard", "settings", "files", "help"] as const

/** Modul domain yang dikenal kit (di luar profil = tidak ikut build/deployment). */
export const DOMAIN_MODULES = [
  "inventory",
  "pos",
  "sales-crm",
  "procurement",
  "manufacturing",
  "finance",
  "projects",
  "hr",
  "reports-analytics",
] as const

export type DomainModuleId = (typeof DOMAIN_MODULES)[number]
