"use client"

import { useMemo, useState, useSyncExternalStore } from "react"
import {
  BookOpenIcon,
  CircleHelpIcon,
  ExternalLinkIcon,
  GlobeIcon,
  MailIcon,
  MessageCircleIcon,
  SearchIcon,
} from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Separator } from "@starter/ui/separator"
import {
  ERP_MODULES,
  getErpModulesSnapshot,
  isModuleAvailableInKit,
  isModuleEnabled,
  isModuleItemEnabled,
  subscribeErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules"
import {
  HELP_ADMIN_CONTACT,
  HELP_DOC_SECTIONS,
  type HelpDocSection,
} from "@/lib/help-docs"
import { useTx } from "@/lib/i18n"

function moduleLabelId(id: ErpModuleId): string {
  const labels: Record<ErpModuleId, string> = {
    dashboard: "Dasbor",
    messaging: "Pesan tim",
    finance: "Keuangan",
    procurement: "Pembelian",
    inventory: "Persediaan",
    sales: "Penjualan & Kasir",
    manufacturing: "Produksi",
    projects: "Proyek",
    hr: "SDM",
    settings: "Pengaturan",
  }
  return labels[id] ?? id
}

function sectionIsActive(section: HelpDocSection): boolean {
  if (section.moduleId == null) return true
  if (!isModuleAvailableInKit(section.moduleId)) return false
  if (!isModuleEnabled(section.moduleId)) return false
  if (!section.itemId) return true
  return isModuleItemEnabled(section.moduleId, section.itemId)
}

export function HelpPage() {
  const tx = useTx()
  const [query, setQuery] = useState("")
  const [activeId, setActiveId] = useState<string | null>(null)

  const modulesSnapshot = useSyncExternalStore(
    subscribeErpModules,
    getErpModulesSnapshot,
    () => "",
  )

  const sections = useMemo(() => {
    void modulesSnapshot
    const q = query.trim().toLowerCase()
    return HELP_DOC_SECTIONS.filter((section) => {
      if (!sectionIsActive(section)) return false
      if (!q) return true
      const hay = [
        section.title,
        section.summary,
        ...section.steps,
        ...(section.tips ?? []),
        section.moduleId ? moduleLabelId(section.moduleId) : "umum",
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [query, modulesSnapshot])

  const groups = useMemo(() => {
    const map = new Map<string, HelpDocSection[]>()
    for (const section of sections) {
      const key = section.moduleId ? moduleLabelId(section.moduleId) : "Umum & pengaturan"
      const list = map.get(key) ?? []
      list.push(section)
      map.set(key, list)
    }
    return [...map.entries()]
  }, [sections])

  const activeModules = useMemo(() => {
    void modulesSnapshot
    return ERP_MODULES.filter(
      (m) => m.availableInKit !== false && isModuleEnabled(m.id),
    ).map((m) => moduleLabelId(m.id))
  }, [modulesSnapshot])

  function scrollTo(id: string) {
    setActiveId(id)
    const el = document.getElementById(`help-${id}`)
    el?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">
            {tx("User guide", "Petunjuk pengguna")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Plain-language documentation for every active module in your store. This app runs offline — use the admin contacts below if you need a person to help.",
              "Dokumentasi bahasa sederhana untuk setiap modul yang aktif di toko Anda. Aplikasi ini offline — hubungi administrator di bawah bila butuh bantuan orang.",
            )}
          </p>
        </div>
        <Badge variant="secondary" className="w-fit gap-1.5">
          <CircleHelpIcon className="size-3.5" />
          {sections.length}{" "}
          {tx("topics", "topik")}
        </Badge>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageCircleIcon className="size-4" />
            {tx("Contact system administrator", "Hubungi administrator sistem")}
          </CardTitle>
          <CardDescription>
            {tx(
              "There is no in-app support ticket (offline). Contact LUNAKERAS admin through one of these channels.",
              "Tidak ada formulir tiket di aplikasi (mode offline). Hubungi admin LUNAKERAS lewat salah satu saluran berikut.",
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Button asChild variant="outline" className="justify-start gap-2">
            <a href={`mailto:${HELP_ADMIN_CONTACT.email}`}>
              <MailIcon className="size-4" />
              {HELP_ADMIN_CONTACT.email}
            </a>
          </Button>
          <Button asChild variant="outline" className="justify-start gap-2">
            <a href={HELP_ADMIN_CONTACT.website} target="_blank" rel="noreferrer">
              <GlobeIcon className="size-4" />
              {HELP_ADMIN_CONTACT.websiteLabel}
              <ExternalLinkIcon className="size-3.5 opacity-60" />
            </a>
          </Button>
          <Button asChild variant="outline" className="justify-start gap-2">
            <a href={HELP_ADMIN_CONTACT.whatsappLink} target="_blank" rel="noreferrer">
              <MessageCircleIcon className="size-4" />
              WhatsApp {HELP_ADMIN_CONTACT.whatsapp}
              <ExternalLinkIcon className="size-3.5 opacity-60" />
            </a>
          </Button>
        </CardContent>
      </Card>

      <div className="relative max-w-xl">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tx("Search the guide…", "Cari di petunjuk…")}
          data-testid="help-search"
        />
      </div>

      {activeModules.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          {tx("Modules on in this store:", "Modul aktif di toko ini:")}{" "}
          <span className="text-foreground">{activeModules.join(" · ")}</span>
        </p>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[240px_minmax(0,1fr)]">
        <Card className="h-fit xl:sticky xl:top-4">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <BookOpenIcon className="size-4" />
              {tx("Contents", "Daftar isi")}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid max-h-[70vh] gap-3 overflow-y-auto text-sm">
            {groups.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {tx("No topics match your search.", "Tidak ada topik yang cocok.")}
              </p>
            ) : (
              groups.map(([group, items]) => (
                <div key={group} className="grid gap-1">
                  <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    {group}
                  </p>
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => scrollTo(item.id)}
                      className={`hover:bg-muted rounded-md px-2 py-1.5 text-left text-sm transition-colors ${
                        activeId === item.id ? "bg-muted font-medium" : ""
                      }`}
                    >
                      {item.title}
                    </button>
                  ))}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="grid gap-4">
          {sections.length === 0 ? (
            <Card>
              <CardContent className="text-muted-foreground py-8 text-sm">
                {tx(
                  `No guide entries match “${query}”.`,
                  `Tidak ada petunjuk yang cocok dengan “${query}”.`,
                )}
              </CardContent>
            </Card>
          ) : (
            sections.map((section) => (
              <Card key={section.id} id={`help-${section.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base">{section.title}</CardTitle>
                    {section.moduleId ? (
                      <Badge variant="outline">{moduleLabelId(section.moduleId)}</Badge>
                    ) : (
                      <Badge variant="secondary">{tx("General", "Umum")}</Badge>
                    )}
                  </div>
                  <CardDescription>{section.summary}</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3">
                  <div>
                    <p className="mb-2 text-sm font-medium">
                      {tx("How to use", "Cara memakai")}
                    </p>
                    <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
                      {section.steps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                  {section.tips && section.tips.length > 0 ? (
                    <>
                      <Separator />
                      <div>
                        <p className="mb-2 text-sm font-medium">
                          {tx("Tips", "Tips")}
                        </p>
                        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                          {section.tips.map((tip) => (
                            <li key={tip}>{tip}</li>
                          ))}
                        </ul>
                      </div>
                    </>
                  ) : null}
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
