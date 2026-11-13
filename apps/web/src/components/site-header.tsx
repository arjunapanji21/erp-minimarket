import { Fragment, useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { MoonIcon, SunIcon } from "lucide-react"
import { NotificationsBell } from "@/components/notifications-bell"
import { OnlineStatusIndicator } from "@/components/online-status-indicator"
import { useTheme } from "@/providers/theme-provider"
import { Switch } from "@starter/ui/switch"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@starter/ui/breadcrumb"
import { Separator } from "@starter/ui/separator"
import { SidebarTrigger } from "@starter/ui/sidebar"
import { appNavigate } from "@/lib/app-navigate"
import { getBreadcrumbsForPath } from "@/lib/navigation"
import { translateKnownLabel, useLanguage } from "@/lib/i18n"

function formatHeaderDateTime(date: Date) {
  const day = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(
    date
  )
  const datePart = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
  const time = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
  const timeZone =
    new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? ""

  return `${day}, ${datePart} · ${time} ${timeZone}`.trim()
}

function HeaderDateTime() {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    // Perf Fase 7: jangan re-render shell tiap detik; cukup tiap 30 dtk.
    const id = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  return (
    <time
      dateTime={now.toISOString()}
      className="hidden tabular-nums text-muted-foreground sm:inline-flex sm:items-center sm:text-xs"
      aria-live="polite"
      aria-atomic="true"
    >
      {formatHeaderDateTime(now)}
    </time>
  )
}

export function SiteHeader() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { lang, t } = useLanguage()
  const crumbs = getBreadcrumbsForPath(pathname, search).map((crumb) => ({
    ...crumb,
    label: translateKnownLabel(crumb.label, lang),
  }))
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const isDark = mounted && resolvedTheme === "dark"

  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height) print:hidden">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="h-4! data-vertical:self-center"
        />
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList>
            {crumbs.map((crumb, index) => {
              const isLast = index === crumbs.length - 1
              return (
                <Fragment key={`${crumb.label}-${index}`}>
                  {index > 0 && <BreadcrumbSeparator />}
                  <BreadcrumbItem>
                    {isLast || !crumb.href ? (
                      <BreadcrumbPage className="truncate font-medium">
                        {crumb.label}
                      </BreadcrumbPage>
                    ) : (
                      <BreadcrumbLink asChild>
                        <button
                          type="button"
                          className="truncate"
                          onClick={() => appNavigate(navigate, crumb.href!)}
                        >
                          {crumb.label}
                        </button>
                      </BreadcrumbLink>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              )
            })}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <HeaderDateTime />
          <OnlineStatusIndicator onClick={() => appNavigate(navigate, "/settings?tab=online")} />
          <NotificationsBell />
          <div
            className="flex items-center gap-1.5"
            title={t("shell.toggleDark")}
          >
            <SunIcon
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Switch
              checked={isDark}
              onCheckedChange={(checked) =>
                setTheme(checked ? "dark" : "light")
              }
              aria-label={t("shell.toggleDark")}
              title={t("shell.toggleDark")}
              disabled={!mounted}
            />
            <MoonIcon
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    </header>
  )
}
