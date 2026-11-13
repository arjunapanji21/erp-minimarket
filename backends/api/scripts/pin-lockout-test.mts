/** #22: eskalasi kunci PIN, isolasi remote vs LAN, plafon per username. */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const m = require("../dist/pos/pin-lockout.js") as typeof import("../src/pos/pin-lockout");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`)));

const lan = new m.PinLockout({ maxFails: 5, stepsMs: m.LAN_PIN_STEPS_MS });
let t = 1_000_000;
for (let i = 0; i < 4; i += 1) lan.fail("kasir", t);
check("4 gagal belum terkunci", lan.remainingMs("kasir", t) === 0);
lan.fail("kasir", t);
check("5 gagal → kunci 60 dtk", lan.remainingMs("kasir", t) === 60_000);
t += 60_001;
check("kunci lewat", lan.remainingMs("kasir", t) === 0);
lan.fail("kasir", t);
check("setelah lewat, hitungan mulai lagi (1 gagal tidak mengunci)", lan.remainingMs("kasir", t) === 0);
for (let i = 0; i < 4; i += 1) lan.fail("kasir", t);
check("kunci kedua 5 menit (eskalasi)", lan.remainingMs("kasir", t) === 5 * 60_000);
t += 5 * 60_000 + 1;
for (let i = 0; i < 5; i += 1) lan.fail("kasir", t);
check("kunci ketiga 15 menit", lan.remainingMs("kasir", t) === 15 * 60_000);
t += 15 * 60_000 + 1;
for (let i = 0; i < 5; i += 1) lan.fail("kasir", t);
check("tingkat terakhir dipakai berulang (15 menit)", lan.remainingMs("kasir", t) === 15 * 60_000);
lan.reset("kasir");
check("reset (PIN benar) membuka kunci", lan.remainingMs("kasir", t) === 0);

// Tingkat turun setelah 24 jam tanpa kegagalan.
const d = new m.PinLockout({ maxFails: 2, stepsMs: [1000, 60_000] });
d.fail("u", 0); d.fail("u", 0);
d.fail("u", 2000); d.fail("u", 2000);
check("eskalasi sebelum decay", d.remainingMs("u", 2000) === 60_000);
const later = 3 * 24 * 3_600_000;
d.fail("u", later); d.fail("u", later);
check("decay 24 jam → kembali ke tingkat 1", d.remainingMs("u", later) === 1000);

// Remote: per (user, IP) terpisah; plafon per user lintas IP.
const perIp = new m.PinLockout({ maxFails: 5, stepsMs: m.REMOTE_PIN_STEPS_MS });
const perUser = new m.PinLockout({ maxFails: 30, stepsMs: [15 * 60_000] });
const now = 5_000;
for (let i = 0; i < 5; i += 1) { perIp.fail("owner|1.1.1.1", now); perUser.fail("owner", now); }
check("IP penyerang terkunci", perIp.remainingMs("owner|1.1.1.1", now) > 0);
check("IP lain tidak terkunci", perIp.remainingMs("owner|2.2.2.2", now) === 0);
check("LAN tidak ikut terkunci", lan.remainingMs("owner", now) === 0);
for (let i = 0; i < 25; i += 1) perUser.fail("owner", now);
check("plafon per user lintas IP remote", perUser.remainingMs("owner", now) === 15 * 60_000);

// Memori terbatas.
const small = new m.PinLockout({ maxFails: 5, stepsMs: [1000], maxKeys: 10 });
for (let i = 0; i < 100; i += 1) small.fail(`k${i}`, 1);
check("memori terbatas", (small as unknown as { states: Map<string, unknown> }).states.size <= 10);

console.log(`pin-lockout-test: ${passed} lulus, ${failures.length} gagal`);
if (failures.length) process.exit(1);
