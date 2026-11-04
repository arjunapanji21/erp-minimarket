"use client"

import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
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

function formatHeaderDateTime(date: Date) {
  const day = new Intl.DateTimeFormat("id-ID", { weekday: "short" }).format(date)
  const datePart = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date)
  const time = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
  const timeZone =
    new Intl.DateTimeFormat("id-ID", { timeZoneName: "short" })
      .formatToParts(date)
      .find((part) => part.type === "timeZoneName")?.value ?? ""

  return `${day}, ${datePart} · ${time} ${timeZone}`.trim()
}

function HeaderDateTime() {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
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

type Crumb = { label: string; href?: string }

export function OwnerSiteHeader({
  crumbs,
  publishedLabel,
}: {
  crumbs: Crumb[]
  publishedLabel?: string
}) {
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
                        <Link href={crumb.href} className="truncate">
                          {crumb.label}
                        </Link>
                      </BreadcrumbLink>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              )
            })}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {publishedLabel ? (
            <p className="hidden max-w-[14rem] truncate text-xs text-muted-foreground lg:block">
              {publishedLabel}
            </p>
          ) : null}
          <HeaderDateTime />
        </div>
      </div>
    </header>
  )
}
