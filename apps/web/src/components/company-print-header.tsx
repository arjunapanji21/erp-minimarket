"use client"

import { useEffect, useState } from "react"
import { BRANDING_SETTINGS_EVENT } from "@/lib/branding-settings"
import {
  companyInitials,
  COMPANY_PROFILE_KEY,
  formatPrintedDate,
  loadCompanyInfo,
  type CompanyInfo,
} from "@/lib/company-info"
import { cn } from "@/lib/utils"

type CompanyPrintHeaderProps = {
  /** Report title shown on the right (e.g. "Financial Statements"). */
  title?: string
  /** Optional line under the title (period, currency, scope, …). */
  subtitle?: string
  className?: string
}

/**
 * Shared company header for printed reports. Print-only (screen UI is
 * unchanged) — render it as the first child inside `[data-print-root]` so
 * the global print CSS in `index.css` includes it. Shows the branding logo
 * (initials placeholder box if the logo is missing/fails to load), company
 * name, address / phone / email / website / tax id, and the report title
 * with the printed date.
 */
export function CompanyPrintHeader({ title, subtitle, className }: CompanyPrintHeaderProps) {
  const [company, setCompany] = useState<CompanyInfo>(() => loadCompanyInfo())
  const [logoFailed, setLogoFailed] = useState(false)
  const [printedAt] = useState(() => new Date())

  useEffect(() => {
    const sync = () => {
      setLogoFailed(false)
      setCompany(loadCompanyInfo())
    }
    sync()
    const onStorage = (event: StorageEvent) => {
      if (event.key === COMPANY_PROFILE_KEY || event.key === null) sync()
    }
    window.addEventListener(BRANDING_SETTINGS_EVENT, sync)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(BRANDING_SETTINGS_EVENT, sync)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const contact = [company.phone, company.email, company.website].filter(Boolean).join(" · ")
  const showLogo = Boolean(company.logoUrl) && !logoFailed

  return (
    <header className={cn("company-print-header hidden print:block", className)}>
      <div className="flex items-start gap-4">
        {showLogo ? (
          <img
            src={company.logoUrl}
            alt=""
            onError={() => setLogoFailed(true)}
            className="h-14 max-h-14 w-auto max-w-40 shrink-0 object-contain"
            draggable={false}
          />
        ) : (
          <div
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border text-base font-semibold"
          >
            {companyInitials(company.name)}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-semibold break-words">{company.name}</p>
          {company.legalName && company.legalName !== company.name ? (
            <p className="text-xs break-words text-muted-foreground">{company.legalName}</p>
          ) : null}
          {company.address ? (
            <p className="text-xs whitespace-pre-line break-words text-muted-foreground">{company.address}</p>
          ) : null}
          {contact ? <p className="text-xs break-words text-muted-foreground">{contact}</p> : null}
          {company.taxId ? (
            <p className="text-xs break-words text-muted-foreground">Tax ID / NPWP: {company.taxId}</p>
          ) : null}
        </div>
        {title ? (
          <div className="shrink-0 text-right">
            <p className="text-base leading-tight font-semibold">{title}</p>
            {subtitle ? <p className="text-xs break-words text-muted-foreground">{subtitle}</p> : null}
            <p className="text-xs text-muted-foreground">Printed: {formatPrintedDate(printedAt)}</p>
          </div>
        ) : null}
      </div>
      <div className="mt-3 border-b-2 border-black/70" />
    </header>
  )
}
