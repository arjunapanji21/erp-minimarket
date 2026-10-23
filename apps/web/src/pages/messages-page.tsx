"use client"

import * as React from "react"
import {
  MessageCircleIcon,
  MessagesSquareIcon,
  PencilIcon,
  SearchIcon,
  SendIcon,
} from "lucide-react"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@starter/ui/avatar"
import { Button } from "@starter/ui/button"
import { Bubble, BubbleContent } from "@starter/ui/bubble"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageFooter,
  MessageGroup,
  MessageHeader,
} from "@starter/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@starter/ui/message-scroller"
import { ScrollArea } from "@starter/ui/scroll-area"
import { Separator } from "@starter/ui/separator"
import { cn } from "@/lib/utils"

type ChatMessage = {
  id: string
  from: "me" | "them"
  text: string
  time: string
}

type Conversation = {
  id: string
  name: string
  handle: string
  avatar?: string
  initials: string
  preview: string
  unread?: number
  messages: ChatMessage[]
}

const DEMO_CONVERSATIONS: Conversation[] = [
  {
    id: "alex",
    name: "Alex John",
    handle: "alex_dev",
    initials: "AJ",
    preview: "You: See you later, Alex!",
    unread: 0,
    messages: [
      {
        id: "a1",
        from: "them",
        text: "Hey! Are we still on for the inventory walkthrough?",
        time: "10:12 AM",
      },
      {
        id: "a2",
        from: "me",
        text: "Yes — I'll be at the front counter around 2.",
        time: "10:14 AM",
      },
      {
        id: "a3",
        from: "them",
        text: "Perfect. I'll bring the counted sheets.",
        time: "10:15 AM",
      },
      {
        id: "a4",
        from: "me",
        text: "See you later, Alex!",
        time: "10:16 AM",
      },
    ],
  },
  {
    id: "taylor",
    name: "Taylor Grande",
    handle: "taylor",
    initials: "TG",
    preview: "Can we review the POS shift report?",
    unread: 2,
    messages: [
      {
        id: "t1",
        from: "them",
        text: "Morning — can we review the POS shift report?",
        time: "9:02 AM",
      },
      {
        id: "t2",
        from: "them",
        text: "Cash drawer was $12 over last night.",
        time: "9:03 AM",
      },
    ],
  },
  {
    id: "jordan",
    name: "Jordan Lee",
    handle: "jordan_lee",
    initials: "JL",
    preview: "You: Shared the weekly summary.",
    unread: 0,
    messages: [
      {
        id: "j1",
        from: "me",
        text: "Shared the weekly summary in Reports.",
        time: "Yesterday",
      },
      {
        id: "j2",
        from: "them",
        text: "Thanks — looks good. I'll nudge the team.",
        time: "Yesterday",
      },
    ],
  },
  {
    id: "sam",
    name: "Sam Rivera",
    handle: "ricerivera",
    initials: "SR",
    preview: "Gift cards are restocked.",
    unread: 1,
    messages: [
      {
        id: "s1",
        from: "them",
        text: "Gift cards are restocked behind the register.",
        time: "Mon",
      },
    ],
  },
  {
    id: "morgan",
    name: "Morgan Blake",
    handle: "morganb",
    initials: "MB",
    preview: "You: Workshop seats are full.",
    unread: 0,
    messages: [
      {
        id: "m1",
        from: "them",
        text: "Any seats left for Saturday's workshop?",
        time: "Sun",
      },
      {
        id: "m2",
        from: "me",
        text: "Workshop seats are full.",
        time: "Sun",
      },
    ],
  },
]

function InitialsAvatar({
  name,
  initials,
  src,
}: {
  name: string
  initials: string
  src?: string
}) {
  return (
    <Avatar>
      {src ? <AvatarImage src={src} alt={name} /> : null}
      <AvatarFallback>{initials}</AvatarFallback>
    </Avatar>
  )
}

function groupMessages(messages: ChatMessage[]) {
  const groups: { from: ChatMessage["from"]; items: ChatMessage[] }[] = []
  for (const message of messages) {
    const last = groups[groups.length - 1]
    if (last && last.from === message.from) {
      last.items.push(message)
    } else {
      groups.push({ from: message.from, items: [message] })
    }
  }
  return groups
}

function ThreadView({ conversation }: { conversation: Conversation }) {
  const groups = groupMessages(conversation.messages)

  return (
    <div className="min-h-0 flex-1 overflow-hidden">
      <MessageScrollerProvider>
        <MessageScroller className="h-full">
          <MessageScrollerViewport>
            <MessageScrollerContent className="gap-4 p-4">
              {groups.map((group, gi) => (
                <MessageScrollerItem
                  key={`${conversation.id}-g${gi}`}
                  scrollAnchor={gi === groups.length - 1}
                >
                  <MessageGroup>
                    {group.items.map((message, mi) => {
                      const align = message.from === "me" ? "end" : "start"
                      const isLast = mi === group.items.length - 1
                      return (
                        <Message key={message.id} align={align}>
                          <MessageAvatar>
                            {message.from === "them" && isLast ? (
                              <InitialsAvatar
                                name={conversation.name}
                                initials={conversation.initials}
                                src={conversation.avatar}
                              />
                            ) : null}
                          </MessageAvatar>
                          <MessageContent>
                            {mi === 0 && message.from === "them" ? (
                              <MessageHeader>{conversation.name}</MessageHeader>
                            ) : null}
                            <Bubble
                              variant={
                                message.from === "me" ? "default" : "muted"
                              }
                              align={align}
                            >
                              <BubbleContent>{message.text}</BubbleContent>
                            </Bubble>
                            {isLast ? (
                              <MessageFooter>{message.time}</MessageFooter>
                            ) : null}
                          </MessageContent>
                        </Message>
                      )
                    })}
                  </MessageGroup>
                </MessageScrollerItem>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>
    </div>
  )
}

function Composer({
  draft,
  onDraftChange,
  onSend,
}: {
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
}) {
  return (
    <div className="shrink-0 border-t p-3">
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          onSend()
        }}
      >
        <Input
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="Type a message..."
          aria-label="Message"
          className="flex-1"
        />
        <Button type="submit" size="icon" disabled={!draft.trim()}>
          <SendIcon />
          <span className="sr-only">Send</span>
        </Button>
      </form>
    </div>
  )
}

function NewMessageDialog({
  open,
  onOpenChange,
  people,
  onChat,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  people: Conversation[]
  onChat: (personId: string) => void
}) {
  const [peopleQuery, setPeopleQuery] = React.useState("")
  const [pickedId, setPickedId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) {
      setPeopleQuery("")
      setPickedId(null)
      return
    }
    setPickedId(people[0]?.id ?? null)
  }, [open, people])

  const filteredPeople = React.useMemo(() => {
    const q = peopleQuery.trim().toLowerCase()
    if (!q) return people
    return people.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.handle.toLowerCase().includes(q),
    )
  }, [people, peopleQuery])

  React.useEffect(() => {
    if (!open) return
    if (
      pickedId &&
      filteredPeople.some((p) => p.id === pickedId)
    ) {
      return
    }
    setPickedId(filteredPeople[0]?.id ?? null)
  }, [filteredPeople, open, pickedId])

  function startChat() {
    if (!pickedId) return
    onChat(pickedId)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 sm:max-w-md">
        <DialogHeader className="text-start">
          <DialogTitle className="text-lg font-semibold">
            New message
          </DialogTitle>
          <DialogDescription className="sr-only">
            Search for a person and start a chat.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <p className="text-sm font-medium">To:</p>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)}
              placeholder="Search people..."
              className="pl-8"
              aria-label="Search people"
              autoFocus
            />
          </div>
        </div>

        <ScrollArea className="h-64 rounded-lg border">
          <ul className="flex flex-col p-1" role="listbox" aria-label="People">
            {filteredPeople.map((person) => {
              const selected = person.id === pickedId
              return (
                <li key={person.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => setPickedId(person.id)}
                    onDoubleClick={() => {
                      setPickedId(person.id)
                      onChat(person.id)
                      onOpenChange(false)
                    }}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-muted/60",
                      selected && "bg-muted",
                    )}
                  >
                    <InitialsAvatar
                      name={person.name}
                      initials={person.initials}
                      src={person.avatar}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{person.name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {person.handle}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })}
            {filteredPeople.length === 0 ? (
              <li className="px-3 py-8 text-center text-sm text-muted-foreground">
                No people match your search.
              </li>
            ) : null}
          </ul>
        </ScrollArea>

        <DialogFooter className="-mx-0 -mb-0 border-0 bg-transparent p-0 sm:flex-col">
          <Button
            type="button"
            className="w-full"
            disabled={!pickedId}
            onClick={startChat}
          >
            Chat
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MessagesPage() {
  const [query, setQuery] = React.useState("")
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState("")
  const [composeOpen, setComposeOpen] = React.useState(false)
  const [conversations, setConversations] =
    React.useState<Conversation[]>(DEMO_CONVERSATIONS)

  const selected = conversations.find((c) => c.id === selectedId) ?? null

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.preview.toLowerCase().includes(q),
    )
  }, [conversations, query])

  function selectConversation(id: string) {
    setSelectedId(id)
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)),
    )
  }

  function sendMessage() {
    const text = draft.trim()
    if (!text || !selected) return
    const next: ChatMessage = {
      id: `local-${Date.now()}`,
      from: "me",
      text,
      time: "Just now",
    }
    setConversations((prev) =>
      prev.map((c) =>
        c.id === selected.id
          ? {
              ...c,
              preview: `You: ${text}`,
              messages: [...c.messages, next],
            }
          : c,
      ),
    )
    setDraft("")
  }

  const emptyState = (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <MessagesSquareIcon className="size-12 text-muted-foreground/50" />
      <div className="space-y-1">
        <h3 className="text-lg font-semibold">Your messages</h3>
        <p className="text-sm text-muted-foreground">
          Send a message to start a chat.
        </p>
      </div>
      <Button type="button" onClick={() => setComposeOpen(true)}>
        Send message
      </Button>
    </div>
  )

  return (
    <div className="relative flex h-full min-h-0 flex-1 overflow-hidden bg-background">
      <NewMessageDialog
        open={composeOpen}
        onOpenChange={setComposeOpen}
        people={conversations}
        onChat={selectConversation}
      />

      <aside className="flex w-full min-w-0 flex-col border-r md:w-[340px] md:shrink-0 lg:w-[380px]">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">Inbox</h2>
            <MessageCircleIcon className="size-4 text-muted-foreground" />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Compose message"
            onClick={() => setComposeOpen(true)}
          >
            <PencilIcon />
          </Button>
        </div>

        <div className="px-4 pb-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chat..."
              className="pl-8"
              aria-label="Search conversations"
            />
          </div>
        </div>

        <Separator />

        <ScrollArea className="min-h-0 flex-1">
          <ul className="flex flex-col">
            {filtered.map((conversation) => {
              const active = conversation.id === selectedId
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    onClick={() => selectConversation(conversation.id)}
                    className={cn(
                      "flex w-full items-center gap-3 border-b px-4 py-3 text-left transition-colors hover:bg-muted/60",
                      active && "bg-muted",
                    )}
                  >
                    <InitialsAvatar
                      name={conversation.name}
                      initials={conversation.initials}
                      src={conversation.avatar}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {conversation.name}
                        </span>
                        {conversation.unread ? (
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-medium text-primary-foreground">
                            {conversation.unread}
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-sm text-muted-foreground">
                        {conversation.preview}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })}
            {filtered.length === 0 ? (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                No conversations match your search.
              </li>
            ) : null}
          </ul>
        </ScrollArea>
      </aside>

      <section
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background",
          selected
            ? "absolute inset-0 z-10 flex md:relative md:inset-auto md:z-auto"
            : "hidden md:flex",
        )}
      >
        {selected ? (
          <>
            <div className="flex shrink-0 items-center gap-3 border-b px-4 py-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="md:hidden"
                onClick={() => setSelectedId(null)}
              >
                Back
              </Button>
              <InitialsAvatar
                name={selected.name}
                initials={selected.initials}
                src={selected.avatar}
              />
              <div className="min-w-0">
                <p className="truncate font-medium">{selected.name}</p>
                <p className="hidden text-xs text-muted-foreground md:block">
                  Active now
                </p>
              </div>
            </div>
            <ThreadView conversation={selected} />
            <Composer
              draft={draft}
              onDraftChange={setDraft}
              onSend={sendMessage}
            />
          </>
        ) : (
          emptyState
        )}
      </section>
    </div>
  )
}
