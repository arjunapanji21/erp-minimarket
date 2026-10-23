import type { BaseEntity } from "@starter/contracts"

/**
 * Tipe domain modul antrean — milik modul ini, BUKAN kontrak platform
 * (contracts sengaja generik; ADR-004). Solusi non-ERP seperti antrean
 * klinik/pelayanan publik memakai entitas ini lewat Repository generik.
 */

export type QueueTicketStatus = "waiting" | "called" | "serving" | "done" | "skipped"

export interface QueueTicket extends BaseEntity {
  /** Kode layanan, mis. "A" (umum), "B" (prioritas). */
  serviceCode: string
  /** Nomor urut dalam hari+layanan, mulai dari 1. */
  number: number
  /** Label tampil, mis. "A-012". */
  label: string
  status: QueueTicketStatus
  /** Loket yang melayani; null selama menunggu. */
  counterId: string | null
  /** Tanggal operasional (YYYY-MM-DD) — nomor me-reset per hari. */
  serviceDate: string
  calledAt: string | null
  doneAt: string | null
}

export interface QueueCounter extends BaseEntity {
  code: string
  name: string
  /** Kode layanan yang dilayani loket ini. */
  serviceCodes: string[]
  active: boolean
}
