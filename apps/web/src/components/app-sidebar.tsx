"use client"

import * as React from "react"
import { useLocation } from "react-router-dom"

import { NavMain } from "@/components/nav-main"
import { NavSecondary } from "@/components/nav-secondary"
import { NavUser } from "@/components/nav-user"
import { OutletSwitcher } from "@/components/outlet-switcher"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  useSidebar,
} from "@starter/ui/sidebar"
import { useDirection } from "@/context/direction-provider"
import { useLayout } from "@/context/layout-provider"
import { useEnabledErpModules } from "@/hooks/use-enabled-erp-modules"
import { useSessionUser } from "@/hooks/use-session-user"
import {
  getCurrentPermissions,
  hasPermission,
} from "@/lib/access-control"
import { getEnabledSidebarGroups } from "@/lib/erp-modules"
import { navItemTitle, navModuleLabel, useLanguage } from "@/lib/i18n"
import {
  CircleHelpIcon,
  ClipboardCheckIcon,
  SearchIcon,
  Settings2Icon,
} from "lucide-react"
import {
  APPROVALS_UPDATED_EVENT,
  loadApprovalStore,
  pendingActionableCount,
} from "@/lib/approval-store"
import {
  getMessagingUnreadCount,
  MESSAGING_UPDATED_EVENT,
} from "@/lib/messaging-store"
import {
  getUnreadCount,
  NOTIFICATIONS_INBOX_EVENT,
} from "@/lib/notifications-inbox"

/** Live pending + no-workflow count for the Approval nav badge (hidden at 0). */
function useApprovalPendingCount() {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => {
    const sync = () => {
      try {
        setCount(pendingActionableCount(loadApprovalStore()))
      } catch {
        setCount(0)
      }
    }
    sync()
    window.addEventListener(APPROVALS_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(APPROVALS_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])
  return count
}

function useMessagingUnreadCount() {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => {
    const sync = () => {
      try {
        setCount(getMessagingUnreadCount())
      } catch {
        setCount(0)
      }
    }
    sync()
    window.addEventListener(MESSAGING_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(MESSAGING_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])
  return count
}

function useNotificationsUnreadCount() {
  const [count, setCount] = React.useState(0)
  React.useEffect(() => {
    const sync = () => {
      try {
        setCount(getUnreadCount())
      } catch {
        setCount(0)
      }
    }
    sync()
    window.addEventListener(NOTIFICATIONS_INBOX_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(NOTIFICATIONS_INBOX_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])
  return count
}

function buildNavSecondary(t: (key: string) => string) {
  return [
    {
      title: t("shell.settings"),
      url: "/settings",
      icon: <Settings2Icon />,
    },
    {
      title: t("shell.getHelp"),
      url: "/help",
      icon: <CircleHelpIcon />,
    },
    {
      title: t("shell.search"),
      url: "/search",
      icon: <SearchIcon />,
      action: "search" as const,
    },
  ]
}

/** Keep mounted outside the Sheet so path changes always close the mobile drawer. */
export function CloseSidebarOnNavigate() {
  const { pathname } = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const previousPath = React.useRef(pathname)

  React.useEffect(() => {
    if (!isMobile) {
      previousPath.current = pathname
      return
    }
    if (previousPath.current !== pathname) {
      setOpenMobile(false)
      previousPath.current = pathname
    }
  }, [pathname, isMobile, setOpenMobile])

  return null
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { lang, t } = useLanguage()
  const user = useSessionUser()
  const { collapsible, variant } = useLayout()
  const { dir } = useDirection()
  const enabledModules = useEnabledErpModules()
  const approvalPending = useApprovalPendingCount()
  const messagesUnread = useMessagingUnreadCount()
  const notificationsUnread = useNotificationsUnreadCount()

  const permissions = React.useMemo(() => getCurrentPermissions(), [user.role, user.email])
  const canSeeApprovals = hasPermission("dashboard:approvals")

  const navGroups = React.useMemo(() => {
    return getEnabledSidebarGroups(enabledModules, permissions).map((group) => {
      const items = group.items.map((item) => {
        const Icon = item.icon
        let badge: number | undefined
        if (item.id === "messages" && messagesUnread > 0) badge = messagesUnread
        if (item.id === "notifications" && notificationsUnread > 0) {
          badge = notificationsUnread
        }
        return {
          title: navItemTitle(item.id, item.title, lang),
          url: item.url,
          icon: <Icon />,
          badge,
        }
      })
      // Approval is an explicit operational item (not an ERP module): Dashboard
      // group, after Notifications. Messaging is its own toggleable module.
      if (group.id !== "dashboard") {
        return { label: navModuleLabel(group.id, group.label, lang), items }
      }
      if (canSeeApprovals) {
        const approvalItem = {
          title: t("shell.approval"),
          url: "/approval-inbox",
          icon: <ClipboardCheckIcon />,
          badge: approvalPending > 0 ? approvalPending : undefined,
        }
        const idx = items.findIndex((i) => i.url === "/notifications")
        if (idx >= 0) items.splice(idx + 1, 0, approvalItem)
        else items.push(approvalItem)
      }
      return { label: navModuleLabel(group.id, group.label, lang), items }
    })
  }, [
    enabledModules,
    permissions,
    canSeeApprovals,
    approvalPending,
    messagesUnread,
    notificationsUnread,
    lang,
    t,
  ])

  return (
    <Sidebar
      collapsible={collapsible}
      variant={variant}
      side={dir === "rtl" ? "right" : "left"}
      dir={dir}
      {...props}
    >
      <SidebarHeader className="px-1 pr-12 md:pr-1 group-data-[collapsible=icon]:px-2 group-data-[collapsible=icon]:pr-2">
        <div className="px-2 group-data-[collapsible=icon]:px-0">
          <OutletSwitcher />
        </div>
      </SidebarHeader>
      <SidebarContent className="overscroll-contain px-1 group-data-[collapsible=icon]:px-0">
        <NavMain groups={navGroups} />
        <NavSecondary items={buildNavSecondary(t)} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter className="border-t border-white/10 px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] group-data-[collapsible=icon]:px-2">
        <div className="px-2 group-data-[collapsible=icon]:px-0">
          <NavUser user={{ ...user, avatar: "" }} />
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
