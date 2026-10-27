"use client"

import { useLocation, useNavigate } from "react-router-dom"
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@starter/ui/sidebar"
import { appNavigate } from "@/lib/app-navigate"

export type NavMainItem = {
  title: string
  url: string
  icon?: React.ReactNode
  badge?: number | string
}

export type NavMainGroup = {
  label: string
  items: NavMainItem[]
}

function isNavItemActive(pathname: string, url: string) {
  const itemPath = url.split("?")[0]
  if (pathname === itemPath) return true
  if (
    itemPath === "/projects" &&
    /^\/projects\/[^/]+$/.test(pathname) &&
    pathname !== "/projects/timesheets" &&
    pathname !== "/projects/budgeting"
  ) {
    return true
  }
  return false
}

export function NavMain({ groups }: { groups: NavMainGroup[] }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()

  return (
    <>
      {groups.map((group) => (
        <SidebarGroup key={group.label}>
          <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {group.items.map((item) => (
                <SidebarMenuItem key={`${group.label}-${item.title}`}>
                  <SidebarMenuButton
                    type="button"
                    tooltip={item.title}
                    isActive={isNavItemActive(pathname, item.url)}
                    onClick={() => appNavigate(navigate, item.url)}
                  >
                    {item.icon}
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                  {item.badge != null && item.badge !== 0 ? (
                    <SidebarMenuBadge className="rounded-full bg-primary text-primary-foreground">
                      {item.badge}
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </>
  )
}
