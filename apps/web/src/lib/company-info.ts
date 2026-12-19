import { formatTanggal } from "@/lib/format-date"
import { getLogoSrc, loadBrandingSettings } from "@/lib/branding-settings"

/**
 * Company info — single source of truth for print / export headers.
 *
 * Profile fields are written by Settings → Profile and stored under
 * `starter.company-profile`. The logo is on the same page
 * (`starter.branding` via `branding-settings.ts`): a custom data URL, or the
 * default `/logo.png` asset, so `logoUrl` is never empty.
 */

export const COMPANY_PROFILE_KEY = "starter.company-profile"
export const COMPANY_PROFILE_EVENT = "starter:company-profile"

/** Shown when no company name has been saved yet (matches app title/login). */
export const FALLBACK_COMPANY_NAME = "LUNAKERAS ERP - POS & Back Office"

export type CompanyProfile = {
  legalName: string
  tradingName: string
  taxId: string
  email: string
  phone: string
  /** Nomor WhatsApp owner untuk kirim PO; kosong = pakai `phone`. */
  ownerWhatsapp: string
  address: string
  website: string
}

export const DEFAULT_COMPANY_PROFILE: CompanyProfile = {
  legalName: "",
  tradingName: "",
  taxId: "",
  email: "",
  phone: "",
  ownerWhatsapp: "",
  address: "",
  website: "",
}

/** Normalized company info ready for print headers and CSV preambles. */
export type CompanyInfo = {
  /** Trading name if set, else legal name, else the app name — never empty. */
  name: string
  legalName: string
  tradingName: string
  /** Custom branding logo (data URL) or the default `/logo.png` asset. */
  logoUrl: string
  address: string
  phone: string
  ownerWhatsapp: string
  email: string
  taxId: string
  website: string
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

/** Raw stored profile (empty strings when unset) — used by the Settings form. */
export function loadCompanyProfile(): CompanyProfile {
  try {
    const raw = localStorage.getItem(COMPANY_PROFILE_KEY)
    if (!raw) return { ...DEFAULT_COMPANY_PROFILE }
    const parsed = JSON.parse(raw) as Partial<CompanyProfile>
    return {
      legalName: clean(parsed.legalName),
      tradingName: clean(parsed.tradingName),
      taxId: clean(parsed.taxId),
      email: clean(parsed.email),
      phone: clean(parsed.phone),
      ownerWhatsapp: clean(parsed.ownerWhatsapp),
      address: clean(parsed.address),
      website: clean(parsed.website),
    }
  } catch {
    return { ...DEFAULT_COMPANY_PROFILE }
  }
}

export function saveCompanyProfile(profile: CompanyProfile): CompanyProfile {
  const next: CompanyProfile = {
    legalName: clean(profile.legalName),
    tradingName: clean(profile.tradingName),
    taxId: clean(profile.taxId),
    email: clean(profile.email),
    phone: clean(profile.phone),
    ownerWhatsapp: clean(profile.ownerWhatsapp),
    address: clean(profile.address),
    website: clean(profile.website),
  }
  try {
    localStorage.setItem(COMPANY_PROFILE_KEY, JSON.stringify(next))
    void import("@/lib/business-collections").then(({ syncStorageKeyToNest }) => {
      syncStorageKeyToNest(COMPANY_PROFILE_KEY, next)
    })
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(COMPANY_PROFILE_EVENT))
    }
  } catch {
    // Storage full / unavailable — the form still holds the values.
  }
  return next
}

export function loadCompanyInfo(): CompanyInfo {
  const profile = loadCompanyProfile()
  const name = profile.tradingName || profile.legalName || FALLBACK_COMPANY_NAME
  let logoUrl = ""
  try {
    logoUrl = getLogoSrc(loadBrandingSettings())
  } catch {
    logoUrl = ""
  }
  return { ...profile, name, logoUrl }
}

/** 1–2 letter placeholder shown when there is no (loadable) logo. */
export function companyInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "•"
  )
}

export function formatPrintedDate(date: Date = new Date()): string {
  return formatTanggal(date.toISOString())
}

/**
 * Company header rows prepended to every exported CSV. CSV cannot embed a
 * logo image, so the company name (plus contact details) acts as the
 * textual header. Layout:
 *
 *   <Company name>
 *   <Address>                      (only when set)
 *   <Phone> · <Email> · <Website>  (only parts that are set)
 *   Tax ID / NPWP: <id>            (only when set)
 *   <blank>
 *   <Report title>                 (only when given)
 *   Generated: <date>
 *   <blank>
 *   …then the caller's column headers + data rows…
 */
export function buildCsvPreambleRows(options?: {
  title?: string
  generatedAt?: Date
  company?: CompanyInfo
}): string[][] {
  const company = options?.company ?? loadCompanyInfo()
  const rows: string[][] = [[company.name]]
  if (company.address) rows.push([company.address.replace(/\s*\n\s*/g, ", ")])
  const contact = [company.phone, company.email, company.website].filter(Boolean).join(" · ")
  if (contact) rows.push([contact])
  if (company.taxId) rows.push([`Tax ID / NPWP: ${company.taxId}`])
  rows.push([])
  if (options?.title?.trim()) rows.push([options.title.trim()])
  rows.push([`Dibuat: ${formatPrintedDate(options?.generatedAt ?? new Date())}`])
  rows.push([])
  return rows
}
