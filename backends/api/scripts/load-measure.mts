/**
 * Ukur beban master (#119): katalog besar + 3 klien. Bukan bagian `pnpm test`.
 * Jalankan: pnpm build && node scripts/load-measure.mts [jumlahSKU=25000]
 * Output: jumlah request, byte, waktu, dan CPU proses master per skenario.
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SKU = Number(process.argv[2] ?? 25000);
const CLIENTS = 3;
const PORT = 26000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "M" + randomBytes(6).toString("hex");
const CRITICAL = ["inventory", "vendors", "customers", "members", "goods_receipts", "unit_master", "product_groups", "product_categories"];

async function start(dbFile: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: String(PORT), REQUIRE_DEVICE_TOKEN: "true", PAIRING_CODE: CODE, DATABASE_FILE: dbFile, DATABASE_KIND: "sqlite" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 20000;
  while (Date.now() < until) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return child;
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server tidak start");
}

function cpuSeconds(pid: number): number {
  const out = execFileSync("ps", ["-o", "cputime=", "-p", String(pid)]).toString().trim();
  const parts = out.split(":").map(Number);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

type Stat = { requests: number; bytes: number };
async function get(path: string, token: string, stat: Stat, inm?: string) {
  const res = await fetch(`${BASE}${path}`, { headers: { "x-device-token": token, ...(inm ? { "if-none-match": inm } : {}) } });
  const buf = await res.arrayBuffer();
  stat.requests += 1;
  stat.bytes += buf.byteLength;
  return { res, buf };
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "kit-load-"));
  const file = join(dir, "load.db");
  try {
    let child = await start(file);
    child.kill();
    await new Promise((r) => child.once("exit", r));

    const db = new DatabaseSync(file);
    db.exec("BEGIN");
    const ins = db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('inventory', ?, ?, 1, NULL, ?)");
    for (let i = 0; i < SKU; i++) {
      const id = `sku-${i}`;
      const now = new Date(Date.now() - (SKU - i) * 1000).toISOString();
      const row = {
        id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, originDeviceId: "seed",
        sku: `SKU${String(i).padStart(6, "0")}`, barcode: `899${String(i).padStart(10, "0")}`,
        name: `Produk contoh nomor ${i} ukuran sedang`, category: `Kategori ${i % 40}`, unit: "pcs", quantity: i % 97,
        price: 1000 + (i % 500) * 100, cost: 800 + (i % 500) * 80, status: "in_stock", lowStockThreshold: 5,
        conversions: [{ unit: "dus", factor: 12 }], description: "x".repeat(120),
      };
      ins.run(id, JSON.stringify(row), now);
    }
    db.exec("COMMIT");
    db.close();

    child = await start(file);
    try {
      const pair = await fetch(`${BASE}/devices/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: CODE, name: "Master" }) });
      const token = ((await pair.json()) as { token: string }).token;
      const pid = child.pid!;

      async function scenario(name: string, run: (stat: Stat) => Promise<void>) {
        const stats: Stat[] = Array.from({ length: CLIENTS }, () => ({ requests: 0, bytes: 0 }));
        const cpu0 = cpuSeconds(pid);
        const t0 = performance.now();
        await Promise.all(stats.map((s) => run(s)));
        const ms = performance.now() - t0;
        const cpu = cpuSeconds(pid) - cpu0;
        const req = stats.reduce((a, s) => a + s.requests, 0);
        const bytes = stats.reduce((a, s) => a + s.bytes, 0);
        console.log(`${name.padEnd(44)} req=${String(req).padStart(4)}  ${(bytes / 1024).toFixed(0).padStart(7)} KB  ${ms.toFixed(0).padStart(6)} ms  cpu≈${cpu.toFixed(2)} s`);
      }

      const hydrate = (countFlag: boolean) => async (stat: Stat) => {
        for (let offset = 0; ; offset += 500) {
          const { buf } = await get(`/collections/inventory?limit=500&offset=${offset}&order=asc${countFlag ? "" : "&count=0"}`, token, stat);
          if ((JSON.parse(Buffer.from(buf).toString()) as unknown[]).length < 500) break;
        }
      };
      console.log(`SKU=${SKU}, klien=${CLIENTS} (total semua klien)\n`);
      await scenario("hydrate penuh, dengan COUNT (sebelum #133)", hydrate(true));
      await scenario("hydrate penuh, count=0 (sesudah #133)", hydrate(false));

      const cursor = ((await (await get("/sync/cursor", token, { requests: 0, bytes: 0 })).res.json().catch(() => ({}))) as { cursor?: string }).cursor ?? "0";
      let etag: string | null = null;
      const first = await fetch(`${BASE}/sync/settings-bundle`, { headers: { "x-device-token": token } });
      etag = first.headers.get("etag");
      await scenario("siklus delta 5 menit (kondisi tenang)", async (stat) => {
        await get("/sync/settings-bundle", token, stat, etag ?? undefined);
        await get(`/sync/pull?sinceCursor=${cursor}&limit=200`, token, stat);
        for (const name of CRITICAL) await get(`/collections/${name}?limit=1&order=asc`, token, stat);
      });
      await scenario("siklus delta tanpa cek jumlah koleksi", async (stat) => {
        await get("/sync/settings-bundle", token, stat, etag ?? undefined);
        await get(`/sync/pull?sinceCursor=${cursor}&limit=200`, token, stat);
      });
    } finally {
      child.kill();
      await new Promise((r) => child.once("exit", r));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
