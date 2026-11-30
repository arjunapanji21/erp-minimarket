/** Rate-limited `pos.push_rejected` log: dedupe per cause, global cap, no secrets. */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const m = require("../dist/pos/push-reject-log.js") as typeof import("../src/pos/push-reject-log");
const { ConflictException, ForbiddenException } = require("@nestjs/common") as typeof import("@nestjs/common");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`)));

type Line = { level: string; event: string; data: Record<string, unknown> };
const lines: Line[] = [];
const log = new m.PushRejectLogger({ windowMs: 60_000, maxPerWindow: 3 }, (level, event, data) => lines.push({ level, event, data }));
const base = { event: "pos.push_rejected" as const, deviceId: "dev-1", deviceName: "Kasir 2", registerCode: "K2" };

let t = 1_000_000;
check("baris pertama ditulis", log.report({ ...base, kind: "cash-movement", itemId: "cm-1", status: 409, reason: "Shift sudah tertutup" }, t));
check("ulangan sebab sama dalam jendela diredam", !log.report({ ...base, kind: "cash-movement", itemId: "cm-2", status: 409, reason: "Shift sudah tertutup" }, t + 1000));
check(
  "id berbeda di pesan tetap satu kelompok",
  m.reasonGroup("Id pergerakan kas cm-111 sudah dipakai") === m.reasonGroup("Id pergerakan kas cm-222 sudah dipakai"),
);
t += 60_001;
check("setelah jendela ditulis lagi", log.report({ ...base, kind: "cash-movement", itemId: "cm-3", status: 409, reason: "Shift sudah tertutup" }, t));
check("jumlah redaman ikut dicatat", lines[1]?.data.suppressed === 1);
check("level warn untuk 4xx", lines[1]?.level === "warn");

log.report({ ...base, kind: "sale", itemId: "TRX-1", status: 500, reason: "SQLITE_BUSY" }, t + 1);
check("level error untuk 5xx", lines[2]?.level === "error" && lines[2]?.data.kind === "sale");
log.report({ ...base, deviceId: "dev-7", kind: "sale", status: 500, reason: "x" }, t + 2);
check("plafon global per jendela", !log.report({ ...base, deviceId: "dev-9", kind: "sale", status: 500, reason: "x" }, t + 2));
t += 60_001;
log.report({ ...base, deviceId: "dev-8", kind: "sale", status: 422, reason: "Uang diterima kurang dari total" }, t);
check("jumlah yang dibuang dilaporkan di baris berikutnya", lines.at(-1)?.data.dropped === 1);

const secret = m.safeReason('PIN salah "pin":"123456" x-device-token: abcdefabcdefabcdef kasir@toko.id');
check("rahasia & email disensor", !secret.includes("123456") && !secret.includes("abcdefabcdefabcdef") && !secret.includes("kasir@toko.id"));
check("alasan dipotong", m.safeReason("a".repeat(500)).length <= 200);

const conflict = m.describeRejection(new ConflictException("Shift sudah tertutup"));
check("status & pesan dari HttpException", conflict.status === 409 && conflict.reason === "Shift sudah tertutup");
const structured = m.describeRejection(new ConflictException({ code: "REGISTER_SHIFT_OPEN", message: "Register K2 masih mempunyai shift terbuka" }));
check("pesan dari body terstruktur", structured.status === 409 && /shift terbuka/.test(structured.reason));
check("403 tetap 403", m.describeRejection(new ForbiddenException("Shift ini milik perangkat lain")).status === 403);
check("galat biasa = 500", m.describeRejection(new Error("boom")).status === 500);

if (failures.length) {
  console.error(`push-reject-log-test: ${failures.length} gagal`);
  process.exit(1);
}
console.log(`push-reject-log-test: ${passed} lulus`);
