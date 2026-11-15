/** GET /pos/catalog & /pos/catalog/scan/:code pada katalog besar (30k): akurasi + latensi. */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SKU = Number(process.argv[2] ?? 30000);
const PORT = 24000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "M" + randomBytes(6).toString("hex");
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name} ${JSON.stringify(detail ?? "").slice(0, 300)}`);
  }
}
async function start(dbFile: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: { ...process.env, PORT: String(PORT), REQUIRE_DEVICE_TOKEN: "true", PAIRING_CODE: CODE, DATABASE_FILE: dbFile, DATABASE_KIND: "sqlite" },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const until = Date.now() + 20000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error("server exited early");
    try {
      if ((await fetch(`${BASE}/health`)).ok) return child;
    } catch {
      /* belum siap */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start");
}
async function stop(child: ChildProcess) {
  child.kill();
  await new Promise((r) => child.once("exit", r));
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "kit-catalog-"));
  const file = join(dir, "c.db");
  try {
    let child = await start(file);
    await stop(child);
    const db = new DatabaseSync(file);
    db.exec("BEGIN");
    const ins = db.prepare("INSERT INTO entities (collection, id, data, version, deleted_at, updated_at) VALUES ('inventory', ?, ?, 1, ?, ?)");
    for (let i = 0; i < SKU; i++) {
      const id = `sku-${i}`;
      const now = new Date(Date.now() - (SKU - i) * 1000).toISOString();
      const row = {
        id, version: 1, sku: `SKU${String(i).padStart(6, "0")}`, barcode: `899${String(i).padStart(10, "0")}`,
        name: i === 777 ? "Susu Cokelat Kotak 250ml" : `Produk contoh nomor ${i}`, category: `K${i % 40}`, unit: "pcs", quantity: i % 1000 === 0 ? 0 : 10, lowStockThreshold: 5,
        sellPrice: 1000, conversions: i === 555 ? [{ unit: "dus", factor: 12, barcode: "DUS555" }] : [],
        deletedAt: i === 999 ? now : null,
      };
      ins.run(id, JSON.stringify(row), i === 999 ? now : null, now);
    }
    db.exec("COMMIT");
    db.close();

    child = await start(file);
    try {
      const pair = await fetch(`${BASE}/devices/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: CODE, name: "Master" }) });
      const token = ((await pair.json()) as { token: string }).token;
      const get = async (path: string) => {
        const t0 = performance.now();
        const res = await fetch(`${BASE}${path}`, { headers: { "x-device-token": token } });
        const body = (await res.json().catch(() => null)) as any;
        return { status: res.status, body, ms: performance.now() - t0 };
      };
      const slow: string[] = [];
      const timed = (label: string, r: { ms: number }) => {
        console.log(`      ${label}: ${r.ms.toFixed(0)} ms`);
        if (r.ms > 800) slow.push(label);
      };

      let r = await get("/pos/catalog?q=SKU000123&limit=10");
      timed("sku tepat", r);
      check("sku tepat → satu item di urutan pertama", r.status === 200 && r.body[0]?.id === "sku-123", r.body?.slice?.(0, 2));
      r = await get("/pos/catalog?q=8990000000124");
      timed("barcode tepat", r);
      check("barcode tepat", r.body[0]?.id === "sku-124", r.body?.slice?.(0, 2));
      r = await get("/pos/catalog?q=sku000123&limit=10");
      check("sku huruf kecil tetap ketemu", r.body.some((x: any) => x.id === "sku-123"), r.body?.length);
      r = await get("/pos/catalog?q=cokelat%20susu");
      timed("nama dua kata (urutan bebas)", r);
      check("nama multi-kata", r.body.length === 1 && r.body[0].id === "sku-777", r.body);
      r = await get("/pos/catalog?q=nomor%2012345&limit=40");
      timed("teks bebas", r);
      check("teks bebas mengembalikan hasil sesuai limit", r.body.length > 0 && r.body.length <= 40 && r.body.every((x: any) => /12345/.test(JSON.stringify(x))), r.body?.length);
      r = await get("/pos/catalog?limit=25");
      timed("tanpa kueri", r);
      check("tanpa kueri → limit item terbaru", r.body.length === 25, r.body?.length);
      r = await get("/pos/catalog?q=SKU000999");
      check("item terhapus tidak muncul", !r.body.some((x: any) => x.id === "sku-999"), r.body);
      r = await get("/pos/catalog/scan/DUS555");
      timed("scan barcode konversi", r);
      check("scan barcode satuan konversi", r.status === 200 && r.body.id === "sku-555", r.body);
      r = await get("/pos/catalog/scan/8990000000007");
      timed("scan barcode dasar", r);
      check("scan barcode dasar", r.status === 200 && r.body.id === "sku-7", r.body);
      r = await get("/pos/catalog/scan/TIDAKADA");
      timed("scan kode tak ada", r);
      check("scan kode tak ada → 404", r.status === 404, r.status);
      r = await get("/pos/catalog?q=%25_%5C");
      check("karakter khusus LIKE tidak meledak", r.status === 200 && Array.isArray(r.body), r.status);
      check("semua kueri < 800 ms di katalog " + SKU, slow.length === 0, slow);
      r = await get("/pos/catalog/stats");
      timed("stats stok", r);
      check("stats: total tanpa item terhapus, habis dihitung", r.status === 200 && r.body.total === SKU - 1 && r.body.out === Math.ceil(SKU / 1000) && r.body.low === 0, r.body);
      check("stats: id perhatian dibatasi 24", Array.isArray(r.body?.attentionIds) && r.body.attentionIds.length === 24, r.body?.attentionIds?.length);
      r = await get("/pos/catalog/page?limit=25&offset=0");
      timed("halaman pertama", r);
      check("page: total tanpa item terhapus, 25 baris", r.status === 200 && r.body.total === SKU - 1 && r.body.items.length === 25, { total: r.body?.total, n: r.body?.items?.length });
      check("page: facet kategori & stok terisi", Object.keys(r.body.facets.category).length === 40 && r.body.facets.stock.attention === Math.ceil(SKU / 1000), r.body?.facets?.stock);
      r = await get("/pos/catalog/page?limit=25&offset=25");
      check("page: halaman kedua berbeda", r.body.items.length === 25 && r.body.items[0].id !== "sku-0", r.body.items?.[0]?.id);
      r = await get("/pos/catalog/page?q=nomor%2012&limit=10");
      check("page: kueri menyaring total", r.body.total > 0 && r.body.total < SKU && r.body.items.length === 10 && r.body.items.every((x: any) => /nomor/.test(x.name) && /12/.test(x.name)), r.body?.total);
      r = await get("/pos/catalog/page?stock=attention&limit=50");
      check("page: filter stok menipis/habis", r.body.total === Math.ceil(SKU / 1000) && r.body.items.every((x: any) => x.quantity <= 0), r.body?.total);
      r = await get("/pos/catalog/page?category=K3&status=in_stock&limit=10");
      timed("page filter kategori+status", r);
      check("page: filter kategori + status", r.body.total > 0 && r.body.items.every((x: any) => x.category === "K3"), r.body?.total);
      r = await get("/pos/catalog/page?q=cokelat&limit=10");
      check("page: pencarian nama", r.body.total === 1 && r.body.items[0].id === "sku-777", r.body?.total);
      r = await get("/collections/_counts?names=inventory,promos,tidak_ada_koleksi_ini");
      check("_counts: satu request memuat jumlah banyak koleksi", r.body?.counts?.inventory > SKU - 5 && typeof r.body.counts.promos === "number", JSON.stringify(r.body?.counts));
      const one = await fetch(`${BASE}/collections/inventory?limit=1`, { headers: { "x-device-token": token } });
      check("_counts: sama dengan X-Total-Count", Number(one.headers.get("X-Total-Count")) === r.body?.counts?.inventory);
      const noToken = await fetch(`${BASE}/pos/catalog?q=x`);
      check("tanpa token perangkat ditolak", noToken.status === 401 || noToken.status === 403, noToken.status);
    } finally {
      await stop(child);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${passed} ok, ${failures.length} gagal`);
  if (failures.length) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
