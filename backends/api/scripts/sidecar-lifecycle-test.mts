// E02: sidecar tidak boleh yatim. Jalankan: node scripts/sidecar-lifecycle-test.mts (setelah build).
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash as __ch } from "node:crypto";
const adminKey = (c: string) => __ch("sha256").update(`kit-admin:${c}`).digest("hex");

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed++;
    console.log("  ok ", name);
  } else {
    failures.push(name);
    console.log("  GAGAL", name, detail ?? "");
  }
}

const dir = mkdtempSync(join(tmpdir(), "kit-sidecar-life-"));
const ADMIN_KEY = "K" + Math.random().toString(36).slice(2, 14).padEnd(12, "0");
const CODE = "L" + Math.random().toString(36).slice(2, 10);

function start(port: number, extraEnv: Record<string, string>, stdin: "pipe" | "ignore"): ChildProcess {
  return spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: CODE,
      KIT_ADMIN_KEY: ADMIN_KEY,
      DATABASE_KIND: "sqlite",
      DATABASE_FILE: join(dir, `t-${port}.db`),
      ...extraEnv,
    },
    stdio: [stdin, "ignore", "ignore"],
  });
}

async function waitUp(port: number, child: ChildProcess): Promise<boolean> {
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) return false;
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return true;
    } catch {
      /* belum */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

function waitExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function portFree(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/health`);
    return false;
  } catch {
    return true;
  }
}

const base = 21000 + Math.floor(Math.random() * 2000);
const children: ChildProcess[] = [];
try {
  console.log("Sidecar yatim (E02)");
  // 1. Pipe stdin induk tertutup (aplikasi crash/force-quit) → API berhenti & port bebas.
  const a = start(base, { KIT_PARENT_STDIN: "1" }, "pipe");
  children.push(a);
  check("sidecar jalan dengan pipe stdin induk", await waitUp(base, a));
  a.stdin?.end();
  check("pipe induk tertutup → sidecar berhenti ≤ 6 dtk", await waitExit(a, 6_000));
  check("port dilepas setelah induk mati", await portFree(base));

  // 2. PID induk mati → watchdog menghentikan API.
  const parent = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 1500)"], { stdio: "ignore" });
  children.push(parent);
  const b = start(base + 1, { KIT_PARENT_PID: String(parent.pid), KIT_PARENT_POLL_MS: "300" }, "ignore");
  children.push(b);
  check("sidecar jalan dengan watchdog PID induk", await waitUp(base + 1, b));
  check("PID induk hilang → sidecar berhenti", await waitExit(b, 8_000));

  // 3. Aplikasi baru mengambil alih port dari sidecar lama lewat /admin/shutdown.
  const c = start(base + 2, {}, "ignore");
  children.push(c);
  check("sidecar lama memegang port", await waitUp(base + 2, c));
  const noKey = await fetch(`http://127.0.0.1:${base + 2}/admin/shutdown`, { method: "POST" });
  check("shutdown tanpa x-kit-admin → 403", noKey.status === 403, noKey.status);
  const wrong = await fetch(`http://127.0.0.1:${base + 2}/admin/shutdown`, { method: "POST", headers: { "x-kit-admin": "salah" } });
  check("shutdown dengan kode salah → 403", wrong.status === 403, wrong.status);
  const viaCode = await fetch(`http://127.0.0.1:${base + 2}/admin/shutdown`, { method: "POST", headers: { "x-kit-admin": CODE } });
  check("#17 kode pairing mentah bukan kunci admin → 403", viaCode.status === 403, viaCode.status);
  const viaDerived = await fetch(`http://127.0.0.1:${base + 2}/admin/shutdown`, { method: "POST", headers: { "x-kit-admin": adminKey(CODE) } });
  check("#17 kunci turunan kode pairing ditolak bila KIT_ADMIN_KEY diset → 403", viaDerived.status === 403, viaDerived.status);
  const ok = await fetch(`http://127.0.0.1:${base + 2}/admin/shutdown`, { method: "POST", headers: { "x-kit-admin": ADMIN_KEY } });
  check("shutdown dari loopback + kode master → 202", ok.status === 202, ok.status);
  check("sidecar lama berhenti setelah shutdown", await waitExit(c, 6_000));
  check("port bisa dipakai sidecar baru", await portFree(base + 2));

  // 4. Sidecar kedua pada port yang sama keluar sebelum membuka database / menjalankan timer.
  const first = start(base + 3, {}, "ignore");
  children.push(first);
  check("sidecar pertama melayani port", await waitUp(base + 3, first));
  const dupDb = join(dir, "duplicate.db");
  const dup = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: String(base + 3), DATABASE_KIND: "sqlite", DATABASE_FILE: dupDb, KIT_LOG_STDOUT: "false" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  children.push(dup);
  check("sidecar kedua (port sama) keluar sendiri ≤ 6 dtk", await waitExit(dup, 6_000));
  check("sidecar kedua keluar dengan kode 0", dup.exitCode === 0, dup.exitCode);
  check("sidecar kedua tidak membuka/membuat database", !existsSync(dupDb));
  check("sidecar pertama tetap melayani", (await fetch(`http://127.0.0.1:${base + 3}/health`)).ok);
} finally {
  for (const child of children) if (child.exitCode === null) child.kill();
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\nsiklus sidecar: ${passed} lulus, ${failures.length} gagal`);
if (failures.length) process.exit(1);
