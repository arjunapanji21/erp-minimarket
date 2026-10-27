/**
 * Inbox notifikasi operasional — SoT lokal + dual-write Nest (`notifications`).
 * Tanpa seed demo: daftar kosong sampai event nyata di-push.
 */

import { syncStorageKeyToNest } from "@/lib/business-collections"
import { isBillingEnabled } from "@/lib/deployment-mode"
import { isSeedBlank } from "@/lib/seed-profile"

export const NOTIFICATIONS_INBOX_KEY = "starter.notifications-inbox"
export const NOTIFICATIONS_INBOX_EVENT = "starter:notifications-inbox"

export type InboxNotification = {
  id: string
  title: string
  body: string
  createdAt: string
  category: "security" | "sync" | "mention" | "billing" | "system"
  read?: boolean
}

type InboxStorage = {
  items: InboxNotification[]
}

/** Judul dari seed UI lama — dibuang saat seedProfile blank. */
const DEMO_TITLES = new Set([
  "export ready",
  "you were mentioned",
  "workspace synced",
  "new sign-in",
  "invoice available",
  "report failed",
  "password changed",
  "device paired",
  "backup complete",
  "low stock alert",
])

function isDemoNotification(item: InboxNotification): boolean {
  if (item.id.startsWith("demo") || item.id.startsWith("n_demo")) return true
  if (DEMO_TITLES.has(item.title.trim().toLowerCase())) return true
  const hay = `${item.title} ${item.body}`.toLowerCase()
  if (hay.includes("harbor cafe")) return true
  if (hay.includes("q3 inventory")) return true
  if (hay.includes("pro plan")) return true
  if (hay.includes("@starter.local")) return true
  return false
}

function normalizeItem(raw: unknown): InboxNotification | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Partial<InboxNotification>
  if (typeof row.id !== "string" || typeof row.title !== "string") return null
  const category = row.category
  const allowed =
    category === "security" ||
    category === "sync" ||
    category === "mention" ||
    category === "billing" ||
    category === "system"
  return {
    id: row.id,
    title: row.title,
    body: typeof row.body === "string" ? row.body : "",
    createdAt:
      typeof row.createdAt === "string" && row.createdAt
        ? row.createdAt
        : new Date().toISOString(),
    category: allowed ? category : "system",
    read: Boolean(row.read),
  }
}

function loadStorage(): InboxStorage {
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_INBOX_KEY)
    if (!raw) return { items: [] }
    const parsed = JSON.parse(raw) as Partial<InboxStorage> & {
      readIds?: string[]
    }
    // Format lama { readIds } tanpa items → kosong
    if (!Array.isArray(parsed.items)) return { items: [] }

    let items = parsed.items
      .map(normalizeItem)
      .filter((row): row is InboxNotification => Boolean(row))

    if (isSeedBlank()) {
      const cleaned = items.filter((item) => !isDemoNotification(item))
      if (cleaned.length !== items.length) {
        items = cleaned
        try {
          const payload = { items }
          localStorage.setItem(NOTIFICATIONS_INBOX_KEY, JSON.stringify(payload))
          syncStorageKeyToNest(NOTIFICATIONS_INBOX_KEY, payload)
        } catch {
          /* ignore */
        }
      }
    }

    if (!isBillingEnabled()) {
      items = items.filter((item) => item.category !== "billing")
    }

    return { items }
  } catch {
    return { items: [] }
  }
}

function saveStorage(storage: InboxStorage) {
  localStorage.setItem(NOTIFICATIONS_INBOX_KEY, JSON.stringify(storage))
  syncStorageKeyToNest(NOTIFICATIONS_INBOX_KEY, storage)
  window.dispatchEvent(new Event(NOTIFICATIONS_INBOX_EVENT))
}

export type InboxItem = InboxNotification & { read: boolean }

export function getInboxItems(): InboxItem[] {
  return loadStorage()
    .items.map((item) => ({
      ...item,
      read: Boolean(item.read),
    }))
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
}

export function getUnreadCount() {
  return getInboxItems().filter((item) => !item.read).length
}

export function pushNotification(
  input: Omit<InboxNotification, "id" | "createdAt" | "read"> & {
    id?: string
    createdAt?: string
  },
): InboxNotification | null {
  if (input.category === "billing" && !isBillingEnabled()) {
    return null
  }
  const item: InboxNotification = {
    id: input.id ?? `n_${Date.now().toString(36)}`,
    title: input.title.trim(),
    body: input.body.trim(),
    category: input.category,
    createdAt: input.createdAt ?? new Date().toISOString(),
    read: false,
  }
  if (!item.title) return null
  const storage = loadStorage()
  // Hindari duplikat id
  const without = storage.items.filter((row) => row.id !== item.id)
  saveStorage({ items: [item, ...without].slice(0, 200) })
  return item
}

export function markNotificationRead(id: string) {
  const storage = loadStorage()
  const next = storage.items.map((item) =>
    item.id === id ? { ...item, read: true } : item,
  )
  saveStorage({ items: next })
}

export function markAllNotificationsRead() {
  const storage = loadStorage()
  saveStorage({
    items: storage.items.map((item) => ({ ...item, read: true })),
  })
}

/** Hapus semua notifikasi (opsional admin). */
export function clearNotifications(): void {
  saveStorage({ items: [] })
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
