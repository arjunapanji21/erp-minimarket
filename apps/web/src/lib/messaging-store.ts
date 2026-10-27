/**
 * Modul Messaging — percakapan tim lokal + dual-write Nest (`messages`).
 * Default kosong (production / seedProfile blank).
 */

import { syncStorageKeyToNest } from "@/lib/business-collections"

export const MESSAGING_STORAGE_KEY = "starter.messages"
export const MESSAGING_UPDATED_EVENT = "starter:messages-updated"

export type ChatMessage = {
  id: string
  from: "me" | "them"
  text: string
  time: string
  at: string
}

export type Conversation = {
  id: string
  name: string
  handle: string
  avatar?: string
  initials: string
  preview: string
  unread: number
  messages: ChatMessage[]
  updatedAt: string
}

function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase()
}

function loadRaw(): Conversation[] {
  try {
    const raw = localStorage.getItem(MESSAGING_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: Conversation[] = []
    for (const row of parsed) {
      if (!row || typeof row !== "object") continue
      const c = row as Partial<Conversation>
      if (!c.id || !c.name) continue
      out.push({
        id: String(c.id),
        name: String(c.name),
        handle: String(c.handle ?? c.name).replace(/\s+/g, "_").toLowerCase(),
        avatar: c.avatar,
        initials: String(c.initials || initialsFromName(String(c.name))),
        preview: String(c.preview ?? ""),
        unread: Math.max(0, Number(c.unread) || 0),
        messages: Array.isArray(c.messages) ? (c.messages as ChatMessage[]) : [],
        updatedAt: String(c.updatedAt ?? new Date().toISOString()),
      })
    }
    return out
  } catch {
    return []
  }
}

export function loadConversations(): Conversation[] {
  return loadRaw().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function persistConversations(conversations: Conversation[]): void {
  localStorage.setItem(MESSAGING_STORAGE_KEY, JSON.stringify(conversations))
  syncStorageKeyToNest(MESSAGING_STORAGE_KEY, conversations)
  try {
    window.dispatchEvent(new Event(MESSAGING_UPDATED_EVENT))
  } catch {
    /* ignore */
  }
}

export function getMessagingUnreadCount(): number {
  return loadConversations().reduce((sum, c) => sum + (c.unread || 0), 0)
}

export function markConversationRead(id: string): Conversation[] {
  const next = loadConversations().map((c) =>
    c.id === id ? { ...c, unread: 0 } : c,
  )
  persistConversations(next)
  return next
}

export function appendMessage(
  conversationId: string,
  text: string,
  from: "me" | "them" = "me",
): Conversation[] {
  const trimmed = text.trim()
  if (!trimmed) return loadConversations()
  const now = new Date()
  const msg: ChatMessage = {
    id: `msg_${now.getTime().toString(36)}`,
    from,
    text: trimmed,
    time: now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
    at: now.toISOString(),
  }
  const next = loadConversations().map((c) => {
    if (c.id !== conversationId) return c
    return {
      ...c,
      preview: from === "me" ? `You: ${trimmed}` : trimmed,
      unread: from === "them" ? c.unread + 1 : c.unread,
      messages: [...c.messages, msg],
      updatedAt: now.toISOString(),
    }
  })
  persistConversations(next)
  return next
}

export function startConversation(input: {
  name: string
  handle?: string
}): Conversation {
  const name = input.name.trim()
  const id = `conv_${Date.now().toString(36)}`
  const conversation: Conversation = {
    id,
    name,
    handle: (input.handle ?? name).replace(/\s+/g, "_").toLowerCase(),
    initials: initialsFromName(name),
    preview: "",
    unread: 0,
    messages: [],
    updatedAt: new Date().toISOString(),
  }
  persistConversations([conversation, ...loadConversations()])
  return conversation
}

/** Orang yang bisa diajak chat — dari starter.team (bukan demo). */
export function listMessagingPeople(): Array<{
  id: string
  name: string
  handle: string
  initials: string
}> {
  try {
    const raw = localStorage.getItem("starter.team")
    if (!raw) return []
    const parsed = JSON.parse(raw) as Array<{
      id?: string
      name?: string
      username?: string
      email?: string
    }>
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((m) => m && m.id && m.name)
      .map((m) => ({
        id: String(m.id),
        name: String(m.name),
        handle: String(m.username || m.email || m.name)
          .split("@")[0]!
          .replace(/\s+/g, "_")
          .toLowerCase(),
        initials: initialsFromName(String(m.name)),
      }))
  } catch {
    return []
  }
}
