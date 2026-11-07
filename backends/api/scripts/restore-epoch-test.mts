/**
 * R0: pemulihan SQLite menutup koneksi, menukar file (bukan rename menimpa),
 * menolak salinan yang gagal integrity_check, mencocokkan manifest, dan menaikkan epoch.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "restore-r0-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "kit-master.db");
process.env.KIT_APP_VERSION = "r0-test";
process.env.KIT_LOG_STDOUT = "false";

const { createDataStore } = await import(new URL("../dist/database.js", import.meta.url).href);
const restoreMod = await import(new URL("../dist/system/db-restore.js", import.meta.url).href);
const conflictMod = await import(new URL("../dist/pos/sale-conflict.js", import.meta.url).href);
const epochMod = await import(new URL("../dist/system/db-epoch.js", import.meta.url).href);

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (!ok) {
    console.log(`  FAIL ${name}`, detail ?? "");
    process.exitCode = 1;
    return;
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const dest = join(dir, "swap-dest.txt");
const tmp = join(dir, "swap-tmp.txt");
writeFileSync(dest, "lama");
writeFileSync(tmp, "baru");
restoreMod.swapDatabaseFile(tmp, dest);
check("swap memindah file lama dulu (tidak menimpa di tempat)", readFileSync(dest, "utf8") === "baru");
check("file lama tersimpan sampai verifikasi", readFileSync(restoreMod.retiredDatabasePath(dest), "utf8") === "lama");
restoreMod.rollbackSwappedDatabase(dest);
check("rollback mengembalikan file lama", readFileSync(dest, "utf8") === "lama");

// #24: cabang gagal rename→retired tidak boleh menghapus dest (regresi teks sumber).
{
  const src = readFileSync(new URL("../src/system/db-restore.ts", import.meta.url), "utf8");
  const renameCatch = src.split("renameSync(dest, retired)")[1]?.split("renameSync(tmp, dest)")[0] ?? "";
  check(
    "swap gagal rename retired tidak menghapus dest (#24)",
    /Gagal mengamankan database aktif/.test(renameCatch) && !/rmSync\(\s*dest\b/.test(renameCatch),
    renameCatch.slice(0, 200),
  );
}

const mismatch = restoreMod.compareDbManifests(
  { entities: 2, devices: 1, syncLog: 3, collections: { inventory: 2 } },
  { entities: 1, devices: 1, syncLog: 3, collections: { inventory: 1, pos_sales: 1 } },
);
check(
  "manifest melaporkan selisih tabel dan koleksi",
  mismatch.ok === false && mismatch.mismatches.some((line: string) => line.startsWith("entities:")) && mismatch.mismatches.some((line: string) => line.startsWith("pos_sales:")),
  mismatch.mismatches,
);

check("epoch klien lebih tua ditolak", epochMod.clientEpochIsStale(4, "3") === true);
check("tanpa header epoch tidak ditolak", epochMod.clientEpochIsStale(4, undefined) === false);
check("epoch sama tidak basi", epochMod.clientEpochIsStale(4, "4") === false);

const same = { id: "s1", saleNo: "TRX-1", registerCode: "K1", total: 1000 };
check("id yang sudah ada di master tidak ditimpa", conflictMod.decideIncomingNote(same, null, { ...same, total: 50 }) === "keep-existing");
check(
  "struk bentrok dengan id baru tetap diterima (dinomori ulang)",
  conflictMod.decideIncomingNote(null, same, { id: "lain", saleNo: "TRX-1", registerCode: "K1", total: 1000 }) === "accept-renumbered",
);
check(
  "nota baru diterima",
  conflictMod.decideIncomingNote(null, null, { id: "baru", saleNo: "TRX-9", registerCode: "K1", total: 500 }) === "accept-new",
);

const row = (id: string, name: string) => ({
  id,
  name,
  version: 1,
  deletedAt: null,
  updatedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  originDeviceId: "test",
});

const store = await createDataStore();
await store.put("inventory", row("a", "Teh"));
const backup = join(dir, "backup_toko.db");
await store.snapshotTo(backup);
await store.put("inventory", row("b", "Kopi"));
const before = await store.dbEpoch();
const restored = await store.restoreFrom(backup);
check("restore ok dan epoch naik", restored.ok === true && restored.epoch === before + 1, restored);
check("manifest backup vs database cocok", restored.manifest?.ok === true, restored.manifest);
const rows = await store.all("inventory");
check(
  "isi mengikuti backup, bukan data sesudahnya",
  rows.length === 1 && rows[0]?.id === "a",
  rows.map((item: { id: string }) => item.id),
);

const bad = join(dir, "rusak.db");
writeFileSync(bad, "ini bukan sqlite");
const rejected = await store.restoreFrom(bad);
check("file rusak ditolak dan data tetap", rejected.ok === false && (await store.get("inventory", "a"))?.id === "a", rejected);

console.log(process.exitCode ? `FAILED (${passed} ok)` : `restore epoch: ${passed} ok`);
rmSync(dir, { recursive: true, force: true });
