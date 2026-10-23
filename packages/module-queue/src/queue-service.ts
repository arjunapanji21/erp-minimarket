import { err, ok, type Repository, type Result } from "@starter/contracts"
import type { QueueCounter, QueueTicket } from "./types.ts"

type TicketInput = Omit<QueueTicket, "id" | "createdAt" | "updatedAt" | "version" | "deletedAt" | "originDeviceId">
type CounterInput = Omit<QueueCounter, "id" | "createdAt" | "updatedAt" | "version" | "deletedAt" | "originDeviceId">

const TERMINAL: QueueTicket["status"][] = ["done", "skipped"]

function todayLocal(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function formatLabel(serviceCode: string, number: number): string {
  return `${serviceCode}-${String(number).padStart(3, "0")}`
}

/**
 * Logika antrean di atas Repository generik platform. Modul tidak tahu
 * (dan tidak peduli) apakah repository-nya Memory, Http, atau Local —
 * pertukaran backend adalah urusan konfigurasi (ADR-004/005).
 */
export class QueueService {
  private readonly tickets: Repository<QueueTicket, TicketInput, TicketInput>
  private readonly counters: Repository<QueueCounter, CounterInput, CounterInput>

  constructor(
    tickets: Repository<QueueTicket, TicketInput, TicketInput>,
    counters: Repository<QueueCounter, CounterInput, CounterInput>,
  ) {
    this.tickets = tickets
    this.counters = counters
  }

  async registerCounter(input: CounterInput): Promise<Result<QueueCounter>> {
    return this.counters.create(input)
  }

  /** Ambil nomor: nomor berikutnya untuk layanan pada hari berjalan. */
  async issueTicket(serviceCode: string, now = new Date()): Promise<Result<QueueTicket>> {
    const serviceDate = todayLocal(now)
    const todays = (await this.tickets.list({ includeDeleted: true })).filter(
      (t) => t.serviceCode === serviceCode && t.serviceDate === serviceDate,
    )
    const number = todays.reduce((max, t) => Math.max(max, t.number), 0) + 1
    return this.tickets.create({
      serviceCode,
      number,
      label: formatLabel(serviceCode, number),
      status: "waiting",
      counterId: null,
      serviceDate,
      calledAt: null,
      doneAt: null,
    })
  }

  /** Panggil tiket menunggu tertua untuk loket; tandai sedang dilayani. */
  async callNext(counterId: string, now = new Date()): Promise<Result<QueueTicket>> {
    const counter = await this.counters.getById(counterId)
    if (!counter || counter.deletedAt !== null) return err("not-found", "Loket tidak ditemukan.")
    if (!counter.active) return err("counter-inactive", `Loket ${counter.code} sedang tidak aktif.`)

    const serviceDate = todayLocal(now)
    const waiting = (await this.tickets.list())
      .filter(
        (t) =>
          t.status === "waiting" &&
          t.serviceDate === serviceDate &&
          counter.serviceCodes.includes(t.serviceCode),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number)
    const next = waiting[0]
    if (!next) return err("queue-empty", "Tidak ada antrean menunggu untuk loket ini.")

    return this.tickets.update(next.id, {
      ...next,
      status: "serving",
      counterId,
      calledAt: now.toISOString(),
    })
  }

  async complete(ticketId: string, now = new Date()): Promise<Result<QueueTicket>> {
    return this.transition(ticketId, "serving", "done", { doneAt: now.toISOString() })
  }

  async skip(ticketId: string): Promise<Result<QueueTicket>> {
    const ticket = await this.tickets.getById(ticketId)
    if (!ticket) return err("not-found", "Tiket tidak ditemukan.")
    if (TERMINAL.includes(ticket.status)) {
      return err("invalid-transition", `Tiket ${ticket.label} sudah berstatus ${ticket.status}.`)
    }
    return this.tickets.update(ticketId, { ...ticket, status: "skipped" })
  }

  private async transition(
    ticketId: string,
    from: QueueTicket["status"],
    to: QueueTicket["status"],
    extra: Partial<QueueTicket>,
  ): Promise<Result<QueueTicket>> {
    const ticket = await this.tickets.getById(ticketId)
    if (!ticket) return err("not-found", "Tiket tidak ditemukan.")
    if (ticket.status !== from) {
      return err("invalid-transition", `Tiket ${ticket.label} berstatus ${ticket.status}; tidak bisa menjadi ${to}.`)
    }
    return this.tickets.update(ticketId, { ...ticket, status: to, ...extra })
  }

  /** Ringkasan papan antrean untuk satu hari layanan. */
  async board(serviceDate = todayLocal(new Date())): Promise<{
    waiting: QueueTicket[]
    serving: QueueTicket[]
    doneCount: number
    skippedCount: number
  }> {
    const rows = (await this.tickets.list()).filter((t) => t.serviceDate === serviceDate)
    const byCreated = (a: QueueTicket, b: QueueTicket) => a.createdAt.localeCompare(b.createdAt)
    return {
      waiting: rows.filter((t) => t.status === "waiting").sort(byCreated),
      serving: rows.filter((t) => t.status === "serving").sort(byCreated),
      doneCount: rows.filter((t) => t.status === "done").length,
      skippedCount: rows.filter((t) => t.status === "skipped").length,
    }
  }
}
