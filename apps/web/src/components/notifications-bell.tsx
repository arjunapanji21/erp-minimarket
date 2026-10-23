"use client"

import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { BellIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  getUnreadCount,
  NOTIFICATIONS_INBOX_EVENT,
} from "@/lib/notifications-inbox"

export function NotificationsBell() {
  const [unread, setUnread] = useState(0)

  useEffect(() => {
    function refresh() {
      setUnread(getUnreadCount())
    }
    refresh()
    window.addEventListener(NOTIFICATIONS_INBOX_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(NOTIFICATIONS_INBOX_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  const label =
    unread > 0
      ? `Notifications, ${unread} unread`
      : "Notifications"

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="relative"
      aria-label={label}
      asChild
    >
      <Link to="/notifications">
        <BellIcon className="size-4" />
        {unread > 0 ? (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground tabular-nums">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </Link>
    </Button>
  )
}
