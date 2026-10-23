export const NOTIFICATIONS_INBOX_KEY = "starter.notifications-inbox"
export const NOTIFICATIONS_INBOX_EVENT = "starter:notifications-inbox"

export type InboxNotification = {
  id: string
  title: string
  body: string
  createdAt: string
  category: "security" | "sync" | "mention" | "billing" | "system"
}

type InboxStorage = {
  readIds: string[]
}

/** Fixed demo messages; read state is stored separately. */
export const DEMO_NOTIFICATIONS: InboxNotification[] = [
  {
    id: "n-export-ready",
    title: "Export ready",
    body: "Your Data Library export “Q3 inventory” finished and can be downloaded.",
    createdAt: hoursAgo(1),
    category: "system",
  },
  {
    id: "n-mention-tasks",
    title: "You were mentioned",
    body: "Alex mentioned you on “Finalize POS tax rates” in Harbor Cafe rollout.",
    createdAt: hoursAgo(3),
    category: "mention",
  },
  {
    id: "n-sync-caught-up",
    title: "Workspace synced",
    body: "Offline changes from this device finished syncing with no conflicts.",
    createdAt: hoursAgo(8),
    category: "sync",
  },
  {
    id: "n-security-signin",
    title: "New sign-in",
    body: "A sign-in to your account was detected from Chrome on macOS.",
    createdAt: daysAgo(1),
    category: "security",
  },
  {
    id: "n-billing-invoice",
    title: "Invoice available",
    body: "October invoice for the Pro plan is ready in Billing.",
    createdAt: daysAgo(2),
    category: "billing",
  },
  {
    id: "n-report-failed",
    title: "Report failed",
    body: "Weekly sales report could not run. Check Reports and try again.",
    createdAt: daysAgo(3),
    category: "system",
  },
  {
    id: "n-mention-comment",
    title: "New comment",
    body: "Jordan left a comment on project “Harbor Cafe rollout”.",
    createdAt: daysAgo(4),
    category: "mention",
  },
  {
    id: "n-product-tip",
    title: "Tip: Notification preferences",
    body: "Choose email, push, and in-app alerts under Settings → Notification preferences.",
    createdAt: daysAgo(6),
    category: "system",
  },
]

function hoursAgo(hours: number) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString()
}

function daysAgo(days: number) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

function loadStorage(): InboxStorage {
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_INBOX_KEY)
    if (!raw) return { readIds: [] }
    const parsed = JSON.parse(raw) as Partial<InboxStorage>
    return {
      readIds: Array.isArray(parsed.readIds)
        ? parsed.readIds.filter((id): id is string => typeof id === "string")
        : [],
    }
  } catch {
    return { readIds: [] }
  }
}

function saveStorage(storage: InboxStorage) {
  localStorage.setItem(NOTIFICATIONS_INBOX_KEY, JSON.stringify(storage))
  window.dispatchEvent(new Event(NOTIFICATIONS_INBOX_EVENT))
}

export type InboxItem = InboxNotification & { read: boolean }

export function getInboxItems(): InboxItem[] {
  const { readIds } = loadStorage()
  const readSet = new Set(readIds)
  return DEMO_NOTIFICATIONS.map((item) => ({
    ...item,
    read: readSet.has(item.id),
  })).sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
}

export function getUnreadCount() {
  return getInboxItems().filter((item) => !item.read).length
}

export function markNotificationRead(id: string) {
  const storage = loadStorage()
  if (storage.readIds.includes(id)) return
  saveStorage({ readIds: [...storage.readIds, id] })
}

export function markAllNotificationsRead() {
  saveStorage({
    readIds: DEMO_NOTIFICATIONS.map((item) => item.id),
  })
}

export function formatNotificationTime(iso: string) {
  const date = new Date(iso)
  const diffMs = Date.now() - date.getTime()
  const diffMinutes = Math.round(diffMs / 60_000)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })

  if (Math.abs(diffMinutes) < 60) {
    return rtf.format(-diffMinutes, "minute")
  }

  const diffHours = Math.round(diffMinutes / 60)
  if (Math.abs(diffHours) < 24) {
    return rtf.format(-diffHours, "hour")
  }

  const diffDays = Math.round(diffHours / 24)
  if (Math.abs(diffDays) < 7) {
    return rtf.format(-diffDays, "day")
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(date)
}
