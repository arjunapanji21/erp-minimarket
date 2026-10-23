"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BookOpenIcon,
  CircleHelpIcon,
  LifeBuoyIcon,
  MessageSquareIcon,
  SearchIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Separator } from "@starter/ui/separator"

const HELP_TICKETS_KEY = "starter.help-tickets"

type TicketTopic = "sync" | "offline" | "ui" | "account" | "other"

type HelpTicket = {
  id: string
  topic: TicketTopic
  subject: string
  message: string
  createdAt: string
}

const FAQ = [
  {
    id: "offline",
    title: "How does offline mode work?",
    body: "The web app stores documents in sql.js (SQLite in the browser) and mirrors key lists in localStorage. When Electric/Postgres is available, shapes sync back in the background.",
  },
  {
    id: "sidebar",
    title: "Sidebar looks wrong on mobile",
    body: "On small screens the sidebar opens as a sheet with a solid chrome background. Use the menu button in the header, then close with the X, overlay tap, or by navigating to another page.",
  },
  {
    id: "theme",
    title: "Where do I change theme colors?",
    body: "Go to Settings > Appearance (or tap the gear in the header) to change theme mode, sidebar style, layout, direction, and color presets.",
  },
  {
    id: "desktop",
    title: "How do I run the desktop app?",
    body: "From apps/web, use the Tauri scripts (pnpm tauri:dev). The same Vite frontend loads inside a native window with optional SQLite via the Tauri SQL plugin.",
  },
  {
    id: "mobile",
    title: "Is there a mobile app?",
    body: "Yes — apps/mobile is an Expo TypeScript starter with expo-sqlite for local storage. Shared types live in packages/shared.",
  },
]

function loadTickets(): HelpTicket[] {
  try {
    const raw = localStorage.getItem(HELP_TICKETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as HelpTicket[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function persistTickets(tickets: HelpTicket[]) {
  localStorage.setItem(HELP_TICKETS_KEY, JSON.stringify(tickets))
}

function topicLabel(topic: TicketTopic) {
  switch (topic) {
    case "sync":
      return "Sync / Electric"
    case "offline":
      return "Offline / SQLite"
    case "ui":
      return "UI / Layout"
    case "account":
      return "Account"
    case "other":
      return "Other"
  }
}

export function HelpPage() {
  const [query, setQuery] = useState("")
  const [tickets, setTickets] = useState<HelpTicket[]>([])
  const [topic, setTopic] = useState<TicketTopic>("offline")
  const [subject, setSubject] = useState("")
  const [message, setMessage] = useState("")

  useEffect(() => {
    setTickets(loadTickets())
  }, [])

  const filteredFaq = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return FAQ
    return FAQ.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q),
    )
  }, [query])

  function onSubmitTicket(event: FormEvent) {
    event.preventDefault()
    if (!subject.trim()) {
      toast.error("Subject is required")
      return
    }
    if (!message.trim()) {
      toast.error("Message is required")
      return
    }

    const ticket: HelpTicket = {
      id: crypto.randomUUID(),
      topic,
      subject: subject.trim(),
      message: message.trim(),
      createdAt: new Date().toISOString(),
    }

    const next = [ticket, ...tickets]
    setTickets(next)
    persistTickets(next)
    setSubject("")
    setMessage("")
    setTopic("offline")
    toast.success("Help request saved locally")
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Get Help</h2>
          <p className="text-sm text-muted-foreground">
            Starter-kit FAQ and a local help inbox. Requests stay in this browser.
          </p>
        </div>
        <Badge variant="secondary" className="w-fit">
          <CircleHelpIcon className="size-3.5" />
          {tickets.length} saved request{tickets.length === 1 ? "" : "s"}
        </Badge>
      </div>

      <div className="relative max-w-xl">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search FAQ…"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpenIcon className="size-4" />
              Frequently asked
            </CardTitle>
            <CardDescription>
              Quick answers for offline sync, theme, and platform apps.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {filteredFaq.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No FAQ entries match “{query}”.
              </p>
            ) : (
              filteredFaq.map((item, index) => (
                <div key={item.id} className="grid gap-2">
                  {index > 0 ? <Separator /> : null}
                  <h3 className="text-sm font-medium">{item.title}</h3>
                  <p className="text-sm text-muted-foreground">{item.body}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 self-start">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <LifeBuoyIcon className="size-4" />
                Contact support
              </CardTitle>
              <CardDescription>
                Saves a ticket to localStorage — useful for demos and QA notes.
              </CardDescription>
            </CardHeader>
            <form onSubmit={onSubmitTicket}>
              <CardContent className="grid gap-4">
                <div className="grid gap-2">
                  <Label>Topic</Label>
                  <Select
                    value={topic}
                    onValueChange={(value) => setTopic(value as TicketTopic)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Topic" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sync">Sync / Electric</SelectItem>
                      <SelectItem value="offline">Offline / SQLite</SelectItem>
                      <SelectItem value="ui">UI / Layout</SelectItem>
                      <SelectItem value="account">Account</SelectItem>
                      <SelectItem value="other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="help-subject">Subject</Label>
                  <Input
                    id="help-subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Short summary"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="help-message">Message</Label>
                  <textarea
                    id="help-message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="What happened, and what did you expect?"
                    rows={5}
                    className="border-input bg-transparent placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 flex w-full rounded-lg border px-2.5 py-2 text-sm outline-none focus-visible:ring-3"
                  />
                </div>
              </CardContent>
              <CardFooter>
                <Button type="submit" className="w-full">
                  <MessageSquareIcon />
                  Save help request
                </Button>
              </CardFooter>
            </form>
          </Card>

          {tickets.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Recent requests</CardTitle>
                <CardDescription>
                  Stored only on this device via localStorage.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3">
                {tickets.slice(0, 5).map((ticket) => (
                  <div
                    key={ticket.id}
                    className="rounded-lg border border-border/80 p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">{ticket.subject}</p>
                      <Badge variant="outline">{topicLabel(ticket.topic)}</Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {ticket.message}
                    </p>
                    <p className="mt-2 text-xs tabular-nums text-muted-foreground">
                      {ticket.createdAt.slice(0, 10)}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  )
}
