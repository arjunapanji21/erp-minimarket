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
    id: "master-slave",
    title: "Master dan slave kasir — bagaimana caranya?",
    body: "Satu PC master (IP master dikosongkan) menyimpan data toko. Di PC kasir lain, buka Pengaturan → Peran LAN, isi IP master (tampil di PC master pada menu yang sama), masukkan kode pairing 8 digit, lalu login dengan akun yang dibuat di master.",
  },
  {
    id: "stock",
    title: "Stok beda antar kasir?",
    body: "Stok yang berlaku adalah stok di PC master. Setelah transaksi, kasir mengambil ulang data stok dari master. Buka ulang POS atau tunggu antrean sinkron selesai.",
  },
  {
    id: "backup",
    title: "Di mana backup database toko?",
    body: "Pengaturan → Backup & Pemulihan (di PC master) menyalin database toko ke folder backups dengan nama backup_{outlet}_{yyyymmdd}_{hhiiss}.db. Publikasi Cloud hanya mengirim ringkasan omzet, bukan pengganti backup.",
  },
  {
    id: "print",
    title: "Struk tidak keluar / potong kertas?",
    body: "Pengaturan → Pencetakan: pilih printer (mis. Epson TM-U), lebar 80 mm, potong otomatis nonaktif, lalu Tes Cetak. Pastikan driver printer Windows terpasang.",
  },
  {
    id: "license",
    title: "Lisensi / mode baca saja?",
    body: "Di Pengaturan → Lisensi: salin ID perangkat (HWID), minta kunci lisensi ke vendor, lalu tempel di kolom aktivasi. Tanpa kunci, aplikasi berjalan masa uji coba 30 hari; setelah itu modul menjadi baca-saja sampai lisensi aktif.",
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
      return "LAN / Sync master"
    case "offline":
      return "Offline / SQLite"
    case "ui":
      return "Tampilan"
    case "account":
      return "Akun / PIN"
    case "other":
      return "Lainnya"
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
      toast.error("Subjek wajib diisi")
      return
    }
    if (!message.trim()) {
      toast.error("Pesan wajib diisi")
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
    toast.success("Permintaan bantuan disimpan di perangkat ini")
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Bantuan</h2>
          <p className="text-sm text-muted-foreground">
            FAQ operasional toko (LAN, stok, backup, printer) dan kotak bantuan lokal di perangkat ini.
          </p>
        </div>
        <Badge variant="secondary" className="w-fit">
          <CircleHelpIcon className="size-3.5" />
          {tickets.length} permintaan tersimpan
        </Badge>
      </div>

      <div className="relative max-w-xl">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari FAQ…"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpenIcon className="size-4" />
              Pertanyaan umum
            </CardTitle>
            <CardDescription>
              Jawaban singkat seputar sinkron offline, tema, dan aplikasi.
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
                Hubungi dukungan
              </CardTitle>
              <CardDescription>
                Menyimpan catatan bantuan di perangkat ini untuk diteruskan ke tim dukungan.
              </CardDescription>
            </CardHeader>
            <form onSubmit={onSubmitTicket}>
              <CardContent className="grid gap-4">
                <div className="grid gap-2">
                  <Label>Topik</Label>
                  <Select
                    value={topic}
                    onValueChange={(value) => setTopic(value as TicketTopic)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Topik" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sync">LAN / Sinkron master</SelectItem>
                      <SelectItem value="offline">Offline / SQLite</SelectItem>
                      <SelectItem value="ui">UI / Layout</SelectItem>
                      <SelectItem value="account">Akun</SelectItem>
                      <SelectItem value="other">Lainnya</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="help-subject">Judul</Label>
                  <Input
                    id="help-subject"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Ringkasan singkat"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="help-message">Pesan</Label>
                  <textarea
                    id="help-message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Apa yang terjadi, dan apa yang Anda harapkan?"
                    rows={5}
                    className="border-input bg-transparent placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 flex w-full rounded-lg border px-2.5 py-2 text-sm outline-none focus-visible:ring-3"
                  />
                </div>
              </CardContent>
              <CardFooter>
                <Button type="submit" className="w-full">
                  <MessageSquareIcon />
                  Simpan permintaan bantuan
                </Button>
              </CardFooter>
            </form>
          </Card>

          {tickets.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Permintaan terbaru</CardTitle>
                <CardDescription>
                  Hanya tersimpan di perangkat ini.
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
