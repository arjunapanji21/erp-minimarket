/**
 * Pemilihan transport VFD (printer / serial) dan bentuk permintaan Tauri, tanpa Tauri.
 * Jalankan: node --import ./scripts/register-alias.mjs scripts/vfd-transport-self-check.ts
 */
import assert from "node:assert/strict"
import type { VfdSettings } from "@starter/contracts"
import {
  buildVfdInvokeRequest,
  hasVfdTarget,
  resolveVfdBaud,
  resolveVfdTransport,
  vfdTargetLabel,
} from "@/lib/vfd-transport"

const base: VfdSettings = { enabled: true, protocol: "plain" }

// Pengaturan lama (tanpa field transport) = printer.
assert.equal(resolveVfdTransport(base), "printer")
assert.equal(resolveVfdTransport({ ...base, transport: "printer" }), "printer")
assert.equal(resolveVfdTransport({ ...base, transport: "serial" }), "serial")
assert.equal(resolveVfdTransport({ ...base, transport: "bogus" as never }), "printer")

// Printer: perilaku lama (print_raw).
assert.equal(hasVfdTarget(base), false)
assert.equal(buildVfdInvokeRequest(base, "QQ=="), null)
assert.deepEqual(buildVfdInvokeRequest({ ...base, printer: "VFD1" }, "QQ=="), {
  command: "print_raw",
  args: { printerName: "VFD1", dataBase64: "QQ==" },
})
// Port serial yang tersisa di pengaturan tidak mengubah jalur printer.
assert.equal(
  buildVfdInvokeRequest({ ...base, printer: "VFD1", serialPort: "COM3" }, "QQ==")?.command,
  "print_raw",
)

// Serial: vfd_write_serial dengan baud default 9600.
const serial: VfdSettings = { ...base, transport: "serial" }
assert.equal(hasVfdTarget(serial), false)
assert.equal(hasVfdTarget({ ...serial, serialPort: "   " }), false)
assert.equal(buildVfdInvokeRequest(serial, "QQ=="), null)
assert.deepEqual(buildVfdInvokeRequest({ ...serial, serialPort: " COM3 " }, "QQ=="), {
  command: "vfd_write_serial",
  args: { port: "COM3", baud: 9600, dataBase64: "QQ==" },
})
assert.deepEqual(
  buildVfdInvokeRequest({ ...serial, serialPort: "/dev/ttyUSB0", baudRate: 19200 }, "QQ=="),
  { command: "vfd_write_serial", args: { port: "/dev/ttyUSB0", baud: 19200, dataBase64: "QQ==" } },
)
// Printer tidak dipakai di jalur serial.
assert.equal(
  buildVfdInvokeRequest({ ...serial, printer: "VFD1", serialPort: "COM4" }, "QQ==")?.command,
  "vfd_write_serial",
)

// Baud di luar daftar jatuh ke 9600.
assert.equal(resolveVfdBaud({}), 9600)
assert.equal(resolveVfdBaud({ baudRate: 115200 }), 115200)
assert.equal(resolveVfdBaud({ baudRate: 12345 }), 9600)
assert.equal(resolveVfdBaud({ baudRate: Number.NaN }), 9600)

// Label tujuan.
assert.equal(vfdTargetLabel({ ...base, printer: "VFD1" }), "VFD1")
assert.equal(vfdTargetLabel({ ...serial, serialPort: " COM3 " }), "COM3")

// Di Node (tanpa Tauri) pengirim no-op tanpa error.
const { showVfd, testVfd } = await import("@/lib/vfd-display")
await showVfd(["A", "B"], { force: true, settings: { ...serial, serialPort: "COM3" } })
const result = await testVfd({ ...serial, serialPort: "COM3" })
assert.equal(result.ok, false)

console.log("vfd-transport self-check OK")
