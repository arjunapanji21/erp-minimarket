"use client"

import * as React from "react"
import { CalendarDaysIcon, Link2Icon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { ShellMainContent } from "@/components/shell-main-content"
import { Calendar, CalendarDayButton } from "@starter/ui/calendar"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Separator } from "@starter/ui/separator"
import { cn } from "@/lib/utils"
import {
  addReminder,
  dateKeyFromDate,
  formatReminderDay,
  formatReminderTime,
  getDatesWithReminders,
  getRemindersForDate,
  loadReminders,
  REMINDERS_EVENT,
  removeReminder,
  type Reminder,
} from "@/lib/reminders-store"

export function RemindersPage() {
  const [reminders, setReminders] = React.useState<Reminder[]>([])
  const [selected, setSelected] = React.useState<Date>(() => {
    const today = new Date()
    today.setHours(12, 0, 0, 0)
    return today
  })
  const [month, setMonth] = React.useState<Date>(() => new Date())
  const [title, setTitle] = React.useState("")
  const [time, setTime] = React.useState("")

  function refresh() {
    setReminders(loadReminders())
  }

  React.useEffect(() => {
    refresh()
    function onChange() {
      refresh()
    }
    window.addEventListener(REMINDERS_EVENT, onChange)
    window.addEventListener("storage", onChange)
    return () => {
      window.removeEventListener(REMINDERS_EVENT, onChange)
      window.removeEventListener("storage", onChange)
    }
  }, [])

  const selectedKey = dateKeyFromDate(selected)
  const dayReminders = getRemindersForDate(reminders, selectedKey)
  const reminderDates = getDatesWithReminders(reminders)

  function onConnectGoogle() {
    toast.message("Google Calendar connect is coming soon", {
      description:
        "This offline demo stores reminders locally. Sync wiring will land later.",
    })
  }

  function onAddReminder(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      toast.error("Enter a reminder title")
      return
    }

    try {
      addReminder({
        title: trimmed,
        date: selectedKey,
        time: time || undefined,
      })
      setTitle("")
      setTime("")
      refresh()
      toast.success("Reminder added")
    } catch {
      toast.error("Could not add reminder")
    }
  }

  function onDelete(id: string) {
    removeReminder(id)
    refresh()
    toast.success("Reminder removed")
  }

  return (
    <ShellMainContent className="flex flex-1 flex-col gap-6 py-4 md:gap-8 md:py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Reminders</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Offline demo calendar for local reminders. A Google Calendar
            connection can be wired here later without changing this layout.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onConnectGoogle}>
          <Link2Icon />
          Connect Google Calendar
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(18rem,0.9fr)] lg:items-start">
        <Card className="overflow-hidden">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <CalendarDaysIcon className="size-4 text-muted-foreground" />
              Calendar
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Calendar
              mode="single"
              selected={selected}
              onSelect={(date) => {
                if (date) setSelected(date)
              }}
              month={month}
              onMonthChange={setMonth}
              modifiers={{ hasReminder: reminderDates }}
              className={cn(
                "w-full border-0 bg-transparent p-3 sm:p-4",
                "[--cell-size:2.75rem] sm:[--cell-size:3.5rem] md:[--cell-size:4.25rem] lg:[--cell-size:4.75rem]",
              )}
              classNames={{
                root: "w-full",
                months: "w-full",
                month: "w-full gap-5",
                month_caption: "h-10 text-base",
                caption_label: "text-base font-semibold sm:text-lg",
                weekday: "py-2 text-xs sm:text-sm",
                week: "mt-1.5 gap-1 sm:mt-2 sm:gap-1.5",
                day: "aspect-auto h-auto min-h-(--cell-size)",
              }}
              components={{
                DayButton: ({ modifiers, className, ...props }) => (
                  <CalendarDayButton
                    modifiers={modifiers}
                    className={cn(
                      "min-h-(--cell-size) gap-1 text-sm font-medium sm:text-base",
                      className,
                    )}
                    {...props}
                  >
                    {props.children}
                    {modifiers.hasReminder ? (
                      <span
                        aria-hidden
                        className={cn(
                          "size-1.5 rounded-full bg-primary",
                          modifiers.selected &&
                            "bg-primary-foreground",
                        )}
                      />
                    ) : (
                      <span aria-hidden className="size-1.5 opacity-0" />
                    )}
                  </CalendarDayButton>
                ),
              }}
            />
          </CardContent>
        </Card>

        <Card className="lg:sticky lg:top-4">
          <CardHeader className="border-b">
            <CardTitle className="text-base">
              {formatReminderDay(selected)}
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              {dayReminders.length === 0
                ? "No reminders for this day"
                : `${dayReminders.length} reminder${dayReminders.length === 1 ? "" : "s"}`}
            </p>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 pt-(--card-spacing)">
            <ul className="flex flex-col gap-2">
              {dayReminders.length === 0 ? (
                <li className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                  Pick a day or add a reminder below.
                </li>
              ) : (
                dayReminders.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-3 rounded-lg border bg-background px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatReminderTime(item.time)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${item.title}`}
                      onClick={() => onDelete(item.id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </li>
                ))
              )}
            </ul>

            <Separator />

            <form className="flex flex-col gap-3" onSubmit={onAddReminder}>
              <div className="grid gap-2">
                <Label htmlFor="reminder-title">New reminder</Label>
                <Input
                  id="reminder-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Title"
                  autoComplete="off"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="reminder-time">Time (optional)</Label>
                <Input
                  id="reminder-time"
                  type="time"
                  value={time}
                  onChange={(event) => setTime(event.target.value)}
                />
              </div>
              <Button type="submit" size="sm" className="w-full sm:w-auto">
                <PlusIcon />
                Add for selected day
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </ShellMainContent>
  )
}
