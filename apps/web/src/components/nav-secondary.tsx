"use client"

import * as React from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useSmartSearch } from "@/components/smart-search"
import { appNavigate } from "@/lib/app-navigate"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@starter/ui/sidebar"

export function NavSecondary({
  items,
  ...props
}: {
  items: {
    title: string
    url: string
    icon: React.ReactNode
    action?: "search"
  }[]
} & React.ComponentPropsWithoutRef<typeof SidebarGroup>) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { setOpen } = useSmartSearch()
  const { isMobile, setOpenMobile } = useSidebar()

  function onOpenSearch() {
    if (isMobile) setOpenMobile(false)
    setOpen(true)
  }

  function onNav(url: string) {
    if (isMobile) setOpenMobile(false)
    appNavigate(navigate, url)
  }

  return (
    <SidebarGroup {...props}>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <SidebarMenuItem key={item.title}>
              {item.action === "search" ? (
                <SidebarMenuButton
                  type="button"
                  tooltip={`${item.title} (⌘K)`}
                  onClick={onOpenSearch}
                >
                  {item.icon}
                  <span>{item.title}</span>
                </SidebarMenuButton>
              ) : (
                <SidebarMenuButton
                  type="button"
                  tooltip={item.title}
                  isActive={pathname === item.url.split("?")[0]}
                  onClick={() => onNav(item.url)}
                >
                  {item.icon}
                  <span>{item.title}</span>
                </SidebarMenuButton>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
