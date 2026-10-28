"use client"

import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import {
  BellIcon,
  CheckCheckIcon,
  CheckIcon,
  Settings2Icon,
} from "lucide-react"
import { toast } from "sonner"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Tabs, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { cn } from "@/lib/utils"
import {
  formatNotificationTime,
  getInboxItems,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_INBOX_EVENT,
  type InboxItem,
} from "@/lib/notifications-inbox"

type Filter = "all" | "unread"

function categoryLabel(category: InboxItem["category"]) {
  switch (category) {
    case "security":
      return "Security"
    case "sync":
      return "Sync"
    case "mention":
      return "Mention"
    case "billing":
      return "Billing"
    case "system":
      return "System"
  }
}

export function NotificationsPage() {
  const [items, setItems] = useState<InboxItem[]>([])
  const [filter, setFilter] = useState<Filter>("all")

  function refresh() {
    setItems(getInboxItems())
  }

  useEffect(() => {
    refresh()
    function onChange() {
      refresh()
    }
    window.addEventListener(NOTIFICATIONS_INBOX_EVENT, onChange)
    window.addEventListener("storage", onChange)
    return () => {
      window.removeEventListener(NOTIFICATIONS_INBOX_EVENT, onChange)
      window.removeEventListener("storage", onChange)
    }
  }, [])

  const unreadCount = useMemo(
    () => items.filter((item) => !item.read).length,
    [items],
  )

  const visible = useMemo(() => {
    if (filter === "unread") return items.filter((item) => !item.read)
    return items
  }, [filter, items])

  function onMarkRead(id: string) {
    markNotificationRead(id)
    refresh()
  }

  function onMarkAllRead() {
    markAllNotificationsRead()
    refresh()
    toast.success("All notifications marked as read")
  }

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-6 py-4 md:gap-8 md:py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Notifications</h2>
          <p className="text-sm text-muted-foreground">
            Real alerts from this workspace (approvals, license, system). Empty
            until something happens — no demo data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="w-fit">
            <BellIcon className="size-3.5" />
            {unreadCount} unread
          </Badge>
          <Button variant="outline" size="sm" asChild>
            <Link to="/settings?tab=notifications">
              <Settings2Icon />
              Preferences
            </Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={unreadCount === 0}
            onClick={onMarkAllRead}
          >
            <CheckCheckIcon />
            Mark all read
          </Button>
        </div>
      </div>

      <Tabs
        value={filter}
        onValueChange={(value) => setFilter(value as Filter)}
      >
        <TabsList>
          <TabsTrigger value="all">Semua</TabsTrigger>
          <TabsTrigger value="unread">
            {unreadCount > 0 ? `Unread (${unreadCount})` : "Unread"}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {visible.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center">
          <BellIcon className="size-8 text-muted-foreground/60" />
          <p className="text-sm font-medium">
            {filter === "unread"
              ? "You’re all caught up"
              : "No notifications yet"}
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {filter === "unread"
              ? "There are no unread alerts. Switch to All to review earlier ones."
              : "Approval actions, license changes, and other system events will appear here."}
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-xl border">
          {visible.map((item) => (
            <li
              key={item.id}
              className={cn(
                "flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between",
                !item.read && "bg-muted/40",
              )}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {!item.read ? (
                    <span
                      className="size-2 shrink-0 rounded-full bg-primary"
                      aria-hidden
                    />
                  ) : null}
                  <p className="text-sm font-medium">{item.title}</p>
                  <Badge variant="outline" className="font-normal">
                    {categoryLabel(item.category)}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">{item.body}</p>
                <time
                  dateTime={item.createdAt}
                  className="text-xs text-muted-foreground"
                >
                  {formatNotificationTime(item.createdAt)}
                </time>
              </div>
              {!item.read ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0 self-start"
                  onClick={() => onMarkRead(item.id)}
                >
                  <CheckIcon />
                  Mark as read
                </Button>
              ) : (
                <span className="shrink-0 self-start text-xs text-muted-foreground sm:pt-1">
                  Read
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </ShellMainContent>
  )
}
