/** #253 A4/A5: klasifikasi kegagalan outbox POS. Jalankan: node scripts/pos-outbox-failure-self-check.ts */
import assert from "node:assert/strict"
import {
  classifyOutboxFailure,
  DEVICE_TOKEN_INVALID_CODE,
  isAutoRetryableDeadLetter,
  isRevivableRejectedDeadLetter,
  PIN_LOCKED_CODE,
  appendDeadLetter,
  DEAD_LETTER_WARN_AT,
  isDeadLetterBacklogHigh,
} from "../src/lib/pos-outbox-failure.ts"

class HttpErr extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, message: string, body: unknown = null) {
    super(`HTTP ${status} ${message}`)
    this.status = status
    this.body = body
  }
}

// A5: hanya token perangkat yang dicabut yang memicu unpair.
assert.equal(
  classifyOutboxFailure(new HttpErr(401, "Token perangkat tidak valid", { code: DEVICE_TOKEN_INVALID_CODE })),
  "device-revoked",
)
assert.equal(classifyOutboxFailure(new Error("HTTP 401 Token perangkat tidak valid")), "device-revoked", "master lama")
assert.equal(
  classifyOutboxFailure(new HttpErr(429, "PIN terkunci sementara", { code: PIN_LOCKED_CODE })),
  "pin-locked",
)
assert.equal(
  classifyOutboxFailure(new Error("HTTP 401 PIN terkunci sementara akibat terlalu banyak percobaan")),
  "pin-locked",
  "master lama: PIN terkunci via 401 tidak boleh unpair",
)
assert.equal(classifyOutboxFailure(new Error("HTTP 401 PIN penyetuju tidak valid")), "permanent")

// A4: penolakan bisnis permanen vs sementara.
assert.equal(classifyOutboxFailure(new HttpErr(403, "PIN force-close tidak valid")), "permanent")
assert.equal(classifyOutboxFailure(new HttpErr(422, "Total tidak cocok")), "permanent")
assert.equal(classifyOutboxFailure(new HttpErr(400, "Payload tidak valid")), "permanent")
assert.equal(classifyOutboxFailure(new HttpErr(409, "Nomor struk ganda")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(408, "Timeout")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(429, "Terlalu banyak permintaan")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(500, "Internal")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(503, "Unavailable")), "transient")
assert.equal(classifyOutboxFailure(new TypeError("Failed to fetch")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(404, "Shift penjualan tidak ditemukan")), "transient")
assert.equal(classifyOutboxFailure(new HttpErr(400, "Buka shift dulu")), "transient")

// Dead letter permanen tidak lagi diantre ulang otomatis tiap tick.
assert.equal(isAutoRetryableDeadLetter({ error: "HTTP 403 PIN force-close tidak valid" }), false)
assert.equal(isAutoRetryableDeadLetter({ error: "Master menolak /pos/sales: HTTP 422" }), false)
assert.equal(isAutoRetryableDeadLetter({ error: "HTTP 409 konflik" }), true, "dead letter lama non-permanen")
assert.equal(isAutoRetryableDeadLetter({ error: "Failed to fetch" }), true)

// Re-pair: a 403 rejection (shift of the old device id) is revived once; rejected again → stays dead.
const ownership = { error: "HTTP 403 Shift ini milik perangkat lain" }
assert.equal(isRevivableRejectedDeadLetter(ownership), true, "403 never revived → revive once")
assert.equal(
  isRevivableRejectedDeadLetter({ ...ownership, revivedAt: "2026-11-30T00:00:00.000Z" }),
  false,
  "already revived once → no infinite loop",
)
assert.equal(isRevivableRejectedDeadLetter({ error: "HTTP 422 Total tidak cocok" }), false, "only 403")
assert.equal(isRevivableRejectedDeadLetter({ error: "HTTP 409 Shift sudah tertutup" }), false, "held 409 untouched")
assert.equal(isRevivableRejectedDeadLetter({ error: "Failed to fetch" }), false)

// #253 A10: dead letters are never truncated; a large backlog is flagged for the owner.
let dead: number[] = []
for (let i = 0; i < 2500; i += 1) dead = appendDeadLetter(dead, i)
assert.equal(dead.length, 2500, "no dead letter is dropped past 2000")
assert.equal(dead[0], 2499, "newest first")
assert.equal(dead[2499], 0, "oldest kept")
assert.equal(isDeadLetterBacklogHigh(DEAD_LETTER_WARN_AT - 1), false)
assert.equal(isDeadLetterBacklogHigh(DEAD_LETTER_WARN_AT), true)

// 402 = master read-only for its licence: wait in the queue, never a dead letter (6 Dec 2026).
const lic402 = "HTTP 402 Masa uji habis — aktifkan lisensi di Pengaturan untuk menulis data lagi"
assert.equal(classifyOutboxFailure(new HttpErr(402, "Masa uji habis")), "transient")
assert.equal(classifyOutboxFailure(new Error(lic402)), "transient")
assert.equal(isAutoRetryableDeadLetter({ error: lic402 }), true, "old 402 dead letters are re-queued")

console.log("pos-outbox-failure: ok")
