"use client"

import type { ComponentProps } from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { LogOutIcon } from "lucide-react"
import { Avatar, AvatarFallback } from "@starter/ui/avatar"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@starter/ui/sidebar"
import type { PublicOwnerNavGroup, PublicSiteData } from "@/lib/public-site"
import {
  iconForNav,
  ownerHrefForSlug,
  PUBLIC_CATALOG_NAV,
  resolveOwnerNav,
} from "@/lib/owner-nav"

type Props = {
  site: PublicSiteData
  storeName: string
  ownerLabel?: string
}

function isActivePath(pathname: string, href: string): boolean {
  if (href === "/owner") {
    return pathname === "/owner" || pathname === "/owner/"
  }
  if (href === "/" || href === "/promo" || href === "/produk") {
    return pathname === href
  }
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function OwnerSidebar({
  site,
  storeName,
  ownerLabel = "Owner",
  ...props
}: Props & ComponentProps<typeof Sidebar>) {
  const pathname = usePathname()
  const { setOpenMobile, isMobile } = useSidebar()
  const groups: PublicOwnerNavGroup[] = [
    ...resolveOwnerNav(site),
    PUBLIC_CATALOG_NAV,
  ]

  function closeMobile() {
    if (isMobile) setOpenMobile(false)
  }

  const initials =
    storeName
      .split(/\s+/)
      .map((p) => p[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "OW"

  return (
    <Sidebar collapsible="icon" variant="inset" {...props}>
      <SidebarHeader className="px-1 pr-12 md:pr-1 group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:pr-2">
        <div className="px-2 group-data-[collapsible=icon]:px-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                className="pointer-events-none data-[state=open]:bg-sidebar-accent"
                tooltip={storeName}
              >
                {site.config.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={site.config.logoUrl}
                    alt=""
                    className="size-8 rounded-md object-contain"
                  />
                ) : (
                  <Image
                    src="/logo.png"
                    alt=""
                    width={32}
                    height={32}
                    className="size-8 rounded-md object-contain"
                  />
                )}
                <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate font-medium text-white">
                    {storeName}
                  </span>
                  <span className="truncate text-xs text-white/70">
                    Outlet utama · read-only
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </div>
      </SidebarHeader>

      <SidebarContent className="overscroll-contain px-1 group-data-[collapsible=icon]:px-0">
        {groups.map((group) => (
          <SidebarGroup key={group.id}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const href = ownerHrefForSlug(item.slug)
                  const Icon = iconForNav(item.icon)
                  const active = isActivePath(pathname, href)
                  return (
                    <SidebarMenuItem key={`${group.id}-${item.id}`}>
                      <SidebarMenuButton
                        asChild
                        tooltip={item.title}
                        isActive={active}
                      >
                        <Link href={href} onClick={closeMobile}>
                          <Icon />
                          <span>{item.title}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="border-t border-white/10 px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] group-data-[collapsible=icon]:px-2">
        <div className="px-2 group-data-[collapsible=icon]:px-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <form action="/api/owner/logout" method="post">
                <SidebarMenuButton
                  type="submit"
                  size="lg"
                  tooltip="Keluar"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
                >
                  <Avatar className="size-8 rounded-full grayscale">
                    <AvatarFallback className="rounded-full bg-white/15 text-white">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-medium text-white">
                      {ownerLabel}
                    </span>
                    <span className="truncate text-xs text-white/70">
                      Keluar dari sesi
                    </span>
                  </div>
                  <LogOutIcon className="ml-auto size-4 text-white/80 group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </form>
            </SidebarMenuItem>
          </SidebarMenu>
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
