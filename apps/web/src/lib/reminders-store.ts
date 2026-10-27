import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
export const REMINDERS_STORAGE_KEY = "starter.reminders"
export const REMINDERS_EVENT = "starter:reminders-change"

export type Reminder = {
  id: string
  title: string
  /** Local calendar day as YYYY-MM-DD */
  date: string
  /** Optional local time as HH:mm */
  time?: string
  createdAt: string
}

function createId(): string {
  return `rem_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function toDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base)
  next.setDate(next.getDate() + days)
  return next
}

function createSeedReminders(): Reminder[] {
  if (isSeedBlank()) return []
  const today = new Date()
  today.setHours(12, 0, 0, 0)

  return [
    {
      id: "rem_seed_standup",
      title: "Team standup",
      date: toDateKey(today),
      time: "09:30",
      createdAt: new Date().toISOString(),
    },
    {
      id: "rem_seed_invoice",
      title: "Send weekly invoice draft",
      date: toDateKey(today),
      time: "14:00",
      createdAt: new Date().toISOString(),
    },
    {
      id: "rem_seed_review",
      title: "Review offline sync notes",
      date: toDateKey(addDays(today, 1)),
      time: "11:00",
      createdAt: new Date().toISOString(),
    },
    {
      id: "rem_seed_backup",
      title: "Local backup check",
      date: toDateKey(addDays(today, 3)),
      createdAt: new Date().toISOString(),
    },
  ]
}

function notifyChange() {
  window.dispatchEvent(new Event(REMINDERS_EVENT))
}

export function dateKeyFromDate(date: Date): string {
  return toDateKey(date)
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number)
  return new Date(y, m - 1, d)
}

export function loadReminders(): Reminder[] {
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY)
    if (!raw) {
      const seed = createSeedReminders()
      if (!isSeedBlank()) {
        localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(seed))
      }
      return seed
    }
    const parsed = JSON.parse(raw) as Reminder[]
    if (!Array.isArray(parsed)) return createSeedReminders()
    return parsed.filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        typeof item.date === "string",
    )
  } catch {
    return createSeedReminders()
  }
}

export function persistReminders(reminders: Reminder[]) {
  localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(reminders))
  syncStorageKeyToNest(REMINDERS_STORAGE_KEY, reminders)
  notifyChange()
}

export function addReminder(input: {
  title: string
  date: string
  time?: string
}): Reminder {
  const title = input.title.trim()
  if (!title) {
    throw new Error("Title is required")
  }

  const reminder: Reminder = {
    id: createId(),
    title,
    date: input.date,
    time: input.time?.trim() || undefined,
    createdAt: new Date().toISOString(),
  }

  const next = [...loadReminders(), reminder]
  persistReminders(next)
  return reminder
}

export function removeReminder(id: string) {
  persistReminders(loadReminders().filter((item) => item.id !== id))
}

export function getRemindersForDate(
  reminders: Reminder[],
  date: Date | string,
): Reminder[] {
  const key = typeof date === "string" ? date : toDateKey(date)
  return reminders
    .filter((item) => item.date === key)
    .sort((a, b) => {
      const timeA = a.time ?? "99:99"
      const timeB = b.time ?? "99:99"
      if (timeA !== timeB) return timeA.localeCompare(timeB)
      return a.createdAt.localeCompare(b.createdAt)
    })
}

export function getDatesWithReminders(reminders: Reminder[]): Date[] {
  const keys = new Set(reminders.map((item) => item.date))
  return [...keys].map(parseDateKey)
}

export function formatReminderDay(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  })
}

export function formatReminderTime(time?: string): string {
  if (!time) return "All day"
  const [hours, minutes] = time.split(":").map(Number)
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return time
  const d = new Date()
  d.setHours(hours, minutes, 0, 0)
  return d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })
}
