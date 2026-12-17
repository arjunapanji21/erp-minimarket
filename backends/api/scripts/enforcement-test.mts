/**
 * Uji penegakan server-side LAN master–slave (B10–B17, B19, B20, B06, B14, B24).
 * Menjalankan dist/main.js dengan DB SQLite sementara lalu memanggil API lewat HTTP.
 * Jalankan: pnpm --filter @starter/api test  (build dulu otomatis).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createHash as __ch } from "node:crypto";
const adminKey = (c: string) => __ch("sha256").update(`kit-admin:${c}`).digest("hex");

const PORT = 18000 + Math.floor(Math.random() * 2000);
const MASTER_CODE = "M" + randomBytes(6).toString("hex");
const BASE = `http://127.0.0.1:${PORT}`;
const lanIp = Object.values(networkInterfaces())
  .flat()
  .find((n) => n && n.family === "IPv4" && !n.internal)?.address;
const LAN_BASE = lanIp ? `http://${lanIp}:${PORT}` : null;

let passed = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
  }
}

type Res = { status: number; body: any };
async function call(
  method: string,
  path: string,
  token?: string | null,
  body?: unknown,
  base = BASE,
  userSession?: string | null,
): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-device-token": token } : {}),
      ...(userSession ? { "x-user-session": userSession } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* text */
  }
  return { status: res.status, body: parsed };
}

async function waitForServer(child: ChildProcess) {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error("server exited early");
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("server did not start");
}

function sale(input: {
  register: string;
  shiftId: string | null;
  no: string;
  lines: any[];
  discount?: number;
  tax?: number;
  total?: number;
  tendered?: number;
  completedAt?: string;
  extra?: Record<string, unknown>;
}) {
  const subtotal = input.lines.reduce((s, l) => s + Number(l.lineTotal ?? l.quantity * l.unitPrice), 0);
  const discount = input.discount ?? 0;
  const tax = input.tax ?? 0;
  const total = input.total ?? subtotal - discount + tax;
  return {
    id: `sale-${input.no}`,
    saleNo: `TRX-${input.register}-20261027-${input.no}`,
    registerCode: input.register,
    shiftId: input.shiftId,
    cashierUsername: "kasir1",
    cashierName: "Kasir 1",
    completedAt: input.completedAt ?? new Date().toISOString(),
    lines: input.lines,
    itemCount: input.lines.length,
    subtotal,
    discount,
    tax,
    total,
    paymentMethod: "cash",
    tendered: input.tendered ?? total,
    change: 0,
    status: "completed",
    ...(input.extra ?? {}),
  };
}

const line = (id: string, qty: number, unitPrice: number, unit = "pcs", extra: Record<string, unknown> = {}) => ({
  productId: id,
  name: id,
  sku: id.toUpperCase(),
  quantity: qty,
  unit,
  unitPrice,
  lineTotal: qty * unitPrice,
  ...extra,
});

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "kit-api-test-"));
  const child = spawn(process.execPath, ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(PORT),
      REQUIRE_DEVICE_TOKEN: "true",
      PAIRING_CODE: MASTER_CODE,
      DATABASE_FILE: join(dir, "test.db"),
      DATABASE_KIND: "sqlite",
      ALLOW_NEGATIVE_STOCK: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout?.on("data", (d) => (log += d));
  child.stderr?.on("data", (d) => (log += d));
  try {
    await waitForServer(child);

    console.log("Pairing & perangkat (B12/B17)");
    const m = await call("POST", "/devices/pair", null, { code: MASTER_CODE, name: "Master" });
    check("master pair via loopback dengan kode master", m.status === 201 && m.body.role === "master", m);
    let master = m.body.token as string;
    check("master mendapat register K1", m.body.registerCode === "K1", m.body);
    if (LAN_BASE) {
      const viaLan = await call("POST", "/devices/pair", null, { code: MASTER_CODE, name: "X" }, LAN_BASE);
      check("kode master dari alamat LAN ditolak", viaLan.status === 401, viaLan);
    } else {
      console.log("  (skip: tidak ada IPv4 LAN untuk uji non-loopback)");
    }

    // Bootstrap akun pemilik (P1 #15: insert pertama tanpa sesi), lalu sesi manager
    // untuk aksi istimewa (pairing / cabut / tulis koleksi sensitif).
    const salt = randomBytes(16).toString("hex");
    const hash = pbkdf2Sync("rahasia123", Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex");
    const acc = await call("POST", "/collections/auth_accounts", master, {
      id: "acc-owner",
      email: "owner@toko.id",
      username: "owner",
      name: "Owner",
      role: "superadmin",
      salt,
      hash,
    });
    check("master menulis auth_accounts", acc.status === 201, acc);
    const masterOwnerBootstrap = await call("POST", "/auth/verify", master, {
      login: "owner",
      password: "rahasia123",
    });
    let masterOwnerSess = masterOwnerBootstrap.body?.sessionToken as string;
    check(
      "login owner di master mendapat sesi manager",
      typeof masterOwnerSess === "string" && masterOwnerSess.length >= 32,
      masterOwnerBootstrap.body,
    );
    const refreshMasterOwnerSession = async () => {
      const again = await call("POST", "/auth/verify", master, { login: "owner", password: "rahasia123" });
      masterOwnerSess = again.body?.sessionToken as string;
      return masterOwnerSess;
    };
    const noSessPair = await call("POST", "/devices/pairing-codes", master);
    check("pairing-codes tanpa sesi manager ditolak", noSessPair.status === 403, noSessPair);

    const code1 = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
    check("master membuat kode sekali pakai", code1.status === 201 && /^\d{8}$/.test(code1.body.code), code1);
    const s1 = await call("POST", "/devices/pair", null, { code: code1.body.code, name: "Kasir 1" });
    check("slave-1 pair dengan kode sekali pakai", s1.status === 201 && s1.body.role === "slave", s1);
    const reuse = await call("POST", "/devices/pair", null, { code: code1.body.code, name: "Kasir X" });
    check("kode sekali pakai tidak bisa dipakai ulang", reuse.status === 401, reuse);
    const code2 = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
    const s2 = await call("POST", "/devices/pair", null, { code: code2.body.code, name: "Kasir 2" });
    const slave1 = s1.body.token as string;
    const slave2 = s2.body.token as string;
    const slave1Id = s1.body.deviceId as string;
    const reg1 = s1.body.registerCode as string;
    const reg2 = s2.body.registerCode as string;
    check("register slave unik dari master", reg1 && reg2 && reg1 !== reg2 && reg1 !== "K1", { reg1, reg2 });
    const slaveCode = await call("POST", "/devices/pairing-codes", slave1);
    check("slave tidak bisa membuat kode pairing", slaveCode.status === 403, slaveCode);
    const slaveList = await call("GET", "/devices", slave2);
    check("slave tidak bisa melihat daftar perangkat", slaveList.status === 403, slaveList);
    const slaveRevokeMaster = await call("DELETE", `/devices/${m.body.deviceId}`, slave2, {
      confirmCode: MASTER_CODE,
    });
    check("slave tidak bisa mencabut token master", slaveRevokeMaster.status === 403, slaveRevokeMaster);
    const masterRevokeMaster = await call("DELETE", `/devices/${m.body.deviceId}`, master, undefined, BASE, masterOwnerSess);
    check("token master tidak bisa dicabut lewat API", masterRevokeMaster.status === 403, masterRevokeMaster);
    const masterStill = await call("GET", "/devices/me", master);
    check("master tetap aktif", masterStill.status === 200 && masterStill.body.role === "master", masterStill);
    if (LAN_BASE) {
      for (let i = 0; i < 8; i++) await call("POST", "/devices/pair", null, { code: "00000000" }, LAN_BASE);
      const locked = await call("POST", "/devices/pair", null, { code: "00000000" }, LAN_BASE);
      check("throttle per-IP setelah 8 salah", locked.status === 429, locked);
      const code3 = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
      const other = await call("POST", "/devices/pair", null, { code: code3.body.code, name: "Kasir 3" });
      check("pairing sah dari IP lain tetap jalan saat satu IP diblok", other.status === 201, other);
      if (other.status === 201) {
        await call("DELETE", `/devices/${other.body.deviceId}`, master, undefined, BASE, masterOwnerSess);
      }
    }

    console.log("Rahasia & ACL koleksi (B11/B06/B20)");
    const ownerLogin = await call("POST", "/auth/verify", slave1, { login: "owner", password: "rahasia123" });
    const slaveSecrets = await call("GET", "/collections/auth_accounts?includeSecrets=true", slave1, undefined, BASE, ownerLogin.body?.sessionToken);
    check(
      "slave tidak menerima hash/salt walau includeSecrets=true",
      slaveSecrets.status === 200 && slaveSecrets.body.every((r: any) => !("hash" in r) && !("salt" in r)),
      slaveSecrets.body,
    );
    const masterSecrets = await call("GET", "/collections/auth_accounts?includeSecrets=true", master);
    check("master tetap bisa membaca hash akunnya", masterSecrets.body?.[0]?.hash === hash);
    const slaveWriteAcc = await call("PUT", "/collections/auth_accounts/acc-owner", slave1, { role: "cashier" });
    check("slave tidak bisa menulis auth_accounts", slaveWriteAcc.status === 403, slaveWriteAcc);
    const slaveDelAcc = await call("DELETE", "/collections/auth_accounts/acc-owner", slave1);
    check("slave tidak bisa menghapus auth_accounts", slaveDelAcc.status === 403, slaveDelAcc);
    // E07: aturan loyalti hanya dari master.
    const loySlave = await call("POST", "/collections/loyalty_config", slave1, { id: "loyalty", pointValue: 100000 }, BASE, ownerLogin.body?.sessionToken);
    check("slave tidak bisa mengubah aturan loyalti (E07)", loySlave.status === 403, loySlave);
    // E05: modul toko hanya diatur dari PC master (slave mengikuti), meski sesi owner di slave.
    const modSlave = await call("POST", "/collections/erp_modules", slave1, { id: "modules", procurement: false }, BASE, ownerLogin.body?.sessionToken);
    check("slave tidak bisa mengubah modul toko (E05)", modSlave.status === 403, modSlave);
    const modMaster = await call(
      "POST",
      "/collections/erp_modules",
      master,
      { id: "modules", procurement: true, finance: true },
      BASE,
      masterOwnerSess,
    );
    const modRead = await call("GET", "/collections/erp_modules", slave1);
    check(
      "master mengatur modul; slave membaca (E05)",
      modMaster.status === 201 && modRead.status === 200 && modRead.body?.[0]?.finance === true,
      { modMaster, modRead },
    );
    const meta = await call("GET", "/collections/_device_meta", slave1);
    check("koleksi internal _device_meta tertutup", meta.status === 403, meta);
    const posWrite = await call("POST", "/collections/pos_sales", slave1, { id: "x" });
    check("pos_sales tidak bisa ditulis lewat REST generik", posWrite.status === 403, posWrite);
    const verifyOk = await call("POST", "/auth/verify", slave1, { login: "owner", password: "rahasia123" });
    check("login slave diverifikasi master", verifyOk.status === 201 && verifyOk.body.role === "superadmin" && !("hash" in verifyOk.body), verifyOk);
    check("login slave mendapat token sesi pengguna", typeof verifyOk.body?.sessionToken === "string" && verifyOk.body.sessionToken.length >= 32, verifyOk.body);
    const ownerSession1 = verifyOk.body?.sessionToken as string;
    const verifyBad = await call("POST", "/auth/verify", slave1, { login: "owner@toko.id", password: "salah" });
    check("kata sandi salah ditolak master", verifyBad.status === 401, verifyBad);

    // Item master
    await call("POST", "/collections/inventory", master, {
      id: "mie",
      name: "Mie",
      sku: "MIE",
      unit: "pcs",
      sellPrice: 3500,
      quantity: 100,
      conversions: [{ unit: "dus", factorToBase: 40, sellPrice: 130000 }],
    });
    await call("POST", "/collections/inventory", master, {
      id: "teh",
      name: "Teh",
      sku: "TEH",
      unit: "pcs",
      sellPrice: 5000,
      quantity: 30,
      conversions: [],
    });
    const stale = await call("PUT", "/collections/inventory/mie", master, { name: "Mie Goreng", version: 0 });
    check("PUT dengan versi basi ditolak 409", stale.status === 409, stale);
    const qtyPut = await call("PUT", "/collections/inventory/mie", master, { quantity: 999, sellPrice: 3500 });
    check("PUT tidak bisa mengubah qty stok", qtyPut.status === 200 && qtyPut.body.quantity === 100, qtyPut.body);
    const cur = await call("GET", "/collections/inventory/mie", master);
    const push = await call("POST", "/sync/push", slave1, {
      changes: [
        {
          changeId: "c-partial-1",
          entity: "inventory",
          entityId: "mie",
          operation: "update",
          payload: { name: "Mie Rebus" },
          version: cur.body.version + 1,
          originDeviceId: "x",
          changedAt: new Date().toISOString(),
        },
      ],
    }, BASE, ownerSession1);
    // #19: versi klien yang melompat jauh / jam masa depan tidak dipercaya.
    const jump = await call("POST", "/sync/push", slave1, {
      changes: [{ changeId: "c-jump-1", entity: "inventory", entityId: "mie", operation: "update", payload: { name: "Dibajak" }, version: cur.body.version + 1_000_000, originDeviceId: "x", changedAt: new Date().toISOString() }],
    }, BASE, ownerSession1);
    check("#19 lompatan versi besar ditolak", jump.body?.rejected?.[0]?.reason === "version-jump", jump.body);
    const nanv = await call("POST", "/sync/push", slave1, {
      changes: [{ changeId: "c-nan-1", entity: "inventory", entityId: "mie", operation: "update", payload: { name: "X" }, version: "abc", originDeviceId: "x", changedAt: new Date().toISOString() }],
    }, BASE, ownerSession1);
    check("#19 versi tidak valid ditolak", nanv.body?.rejected?.[0]?.reason === "version-invalid", nanv.body);
    const after = await call("GET", "/collections/inventory/mie", master);
    check(
      "sync push parsial di-merge (harga/qty/konversi tetap)",
      push.status === 201 && after.body.name === "Mie Rebus" && after.body.sellPrice === 3500 && after.body.quantity === 100 && after.body.conversions?.length === 1,
      after.body,
    );
    const pushAcc = await call("POST", "/sync/push", slave1, {
      changes: [
        {
          changeId: "c-acc-1",
          entity: "auth_accounts",
          entityId: "acc-owner",
          operation: "update",
          payload: { role: "cashier" },
          version: 99,
          originDeviceId: "x",
          changedAt: new Date().toISOString(),
        },
      ],
    });
    check("sync push slave ke auth_accounts ditolak", pushAcc.body?.rejected?.length === 1, pushAcc.body);

    console.log("Otorisasi role di PC kasir (E14)");
    const kSalt = randomBytes(16).toString("hex");
    const kHash = pbkdf2Sync("kasir12345", Buffer.from(kSalt, "utf8"), 100_000, 32, "sha256").toString("hex");
    await call(
      "POST",
      "/collections/auth_accounts",
      master,
      {
        id: "acc-kasir",
        email: "kasir@toko.id",
        username: "kasirweb",
        name: "Kasir Web",
        role: "cashier",
        salt: kSalt,
        hash: kHash,
      },
      BASE,
      masterOwnerSess,
    );
    await call("POST", "/collections/audit_logs", master, { id: "audit-1", action: "update", module: "Inventory", entity: "Mie", details: "harga" });
    const cashierLogin = await call("POST", "/auth/verify", slave1, { login: "kasirweb", password: "kasir12345" });
    const cashierSession = cashierLogin.body?.sessionToken as string;
    check("login kasir di slave mendapat sesi (role cashier)", cashierLogin.status === 201 && cashierLogin.body.role === "cashier" && Boolean(cashierSession), cashierLogin.body);

    console.log("Token master idempoten, kuota slave & pencabutan perangkat");
    const oldMasterToken = master;
    let rePair: Res = m;
    for (let i = 0; i < 10; i++) {
      rePair = await call("POST", "/devices/pair", null, { code: MASTER_CODE, name: "Master" });
    }
    check("pairing master berulang tetap sukses & register tetap K1", rePair.status === 201 && rePair.body.role === "master" && rePair.body.registerCode === "K1", rePair.body);
    master = rePair.body.token as string;
    await refreshMasterOwnerSession();
    const tool = await call("POST", "/devices/pair", null, { code: MASTER_CODE, name: "Alat Admin" });
    const masterAfterTool = await call("GET", "/devices/me", rePair.body.token);
    check("pairing master bernama lain tidak mencabut token webview 'Master'", tool.status === 201 && masterAfterTool.status === 200, masterAfterTool.status);
    if (tool.status === 201) {
      const toolAgain = await call("POST", "/devices/pair", null, { code: MASTER_CODE, name: "Alat Admin" });
      const toolOld = await call("GET", "/devices/me", tool.body.token);
      check("pairing ulang nama yang sama menggantikan tokennya sendiri", toolAgain.status === 201 && toolOld.status === 401, toolOld.status);
      await call("DELETE", `/devices/${toolAgain.body.deviceId}`, rePair.body.token, undefined, BASE, masterOwnerSess);
    }
    const oldMasterMe = await call("GET", "/devices/me", oldMasterToken);
    check("token master lama digantikan (401)", oldMasterMe.status === 401, oldMasterMe.status);
    const devs = await call("GET", "/devices", master, undefined, BASE, masterOwnerSess);
    const activeMasters = (Array.isArray(devs.body) ? devs.body : []).filter((d: any) => d.role === "master" && !d.revoked_at);
    check("hanya satu token master aktif (alat admin dicabut)", devs.status === 200 && activeMasters.length === 1 && activeMasters[0].id === rePair.body.deviceId, activeMasters);
    const activeSlaveCount = (Array.isArray(devs.body) ? devs.body : []).filter((d: any) => d.role === "slave" && !d.revoked_at).length;
    const extra: string[] = [];
    for (let i = activeSlaveCount; i < 8; i++) {
      const c = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
      const p = await call("POST", "/devices/pair", null, { code: c.body.code, name: `Kasir Q${i}` });
      if (p.status === 201) extra.push(p.body.deviceId);
    }
    check("8 slave bisa dipasangkan walau master pernah pairing 11x (master tidak dihitung kuota)", extra.length === 8 - activeSlaveCount, { activeSlaveCount, extra: extra.length });
    const overCode = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
    const overPair = await call("POST", "/devices/pair", null, { code: overCode.body.code, name: "Kasir Lebih" });
    check("slave ke-9 ditolak kuota (403)", overPair.status === 403, overPair);
    const masterCashierLogin = await call("POST", "/auth/verify", master, { login: "kasirweb", password: "kasir12345" });
    const masterCashierSess = masterCashierLogin.body?.sessionToken as string;
    const cashierRevoke = await call("DELETE", `/devices/${extra[0]}`, master, undefined, BASE, masterCashierSess);
    check("kasir (sesi cashier) tidak bisa mencabut perangkat → 403", cashierRevoke.status === 403, cashierRevoke);
    const slaveOwnerRevoke = await call("DELETE", `/devices/${extra[0]}`, slave1, undefined, BASE, ownerSession1);
    check("pencabutan dari slave ditolak walau owner → 403", slaveOwnerRevoke.status === 403, slaveOwnerRevoke);
    const masterOwnerLogin = await call("POST", "/auth/verify", master, { login: "owner", password: "rahasia123" });
    const okRevoke = await call("DELETE", `/devices/${extra[0]}`, master, undefined, BASE, masterOwnerLogin.body?.sessionToken);
    check("owner di master mencabut slave", okRevoke.status === 200 && okRevoke.body.revoked === true, okRevoke);
    const againRevoke = await call("DELETE", `/devices/${extra[0]}`, master, undefined, BASE, masterOwnerLogin.body?.sessionToken);
    check("cabut ulang idempoten (200)", againRevoke.status === 200, againRevoke);
    const revokeAudits = ((await call("GET", "/collections/audit_logs", master, undefined, BASE, masterOwnerLogin.body?.sessionToken)).body ?? []).filter(
      (a: any) => a.action === "device-revoke" && a.metadata?.deviceId === extra[0],
    );
    check("pencabutan perangkat tercatat sekali di audit log", revokeAudits.length === 1 && revokeAudits[0].entity === "Perangkat LAN", revokeAudits);
    const listed = (await call("GET", "/devices", master, undefined, BASE, masterOwnerLogin.body?.sessionToken)).body ?? [];
    const masterRow = listed.find((d: any) => d.role === "master" && !d.revoked_at);
    check("daftar perangkat memuat lastSeenAt perangkat aktif", typeof masterRow?.lastSeenAt === "string" && Date.now() - Date.parse(masterRow.lastSeenAt) < 120_000, masterRow);
    // #253 A11: the code rejected by the quota was not burned; it pairs once a slot is free.
    const retryOver = await call("POST", "/devices/pair", null, { code: overCode.body.code, name: "Kasir Lebih" });
    check("kode yang ditolak kuota tetap berlaku setelah slot dicabut (A11)", retryOver.status === 201 && retryOver.body.role === "slave", retryOver);
    const retryOverAgain = await call("POST", "/devices/pair", null, { code: overCode.body.code, name: "Kasir Lebih 2" });
    check("kode sekali pakai habis setelah pairing sukses", retryOverAgain.status === 401, retryOverAgain);
    // Free the slot again so the replacement-pairing check below still has room.
    if (retryOver.body?.deviceId) {
      await call("DELETE", `/devices/${retryOver.body.deviceId}`, master, undefined, BASE, masterOwnerLogin.body?.sessionToken);
    }
    const staleOld = await call(
      "DELETE",
      `/devices/${m.body.deviceId}`,
      master,
      undefined,
      BASE,
      masterOwnerLogin.body?.sessionToken,
    );
    check("token master lama (sudah diganti) bisa 'dicabut' idempoten", staleOld.status === 200, staleOld);
    const freedCode = await call(
      "POST",
      "/devices/pairing-codes",
      master,
      undefined,
      BASE,
      masterOwnerLogin.body?.sessionToken,
    );
    const freed = await call("POST", "/devices/pair", null, { code: freedCode.body.code, name: "Kasir Pengganti" });
    check("setelah dicabut, slave baru bisa dipasangkan", freed.status === 201 && freed.body.role === "slave", freed);
    for (const id of [...extra.slice(1), freed.body?.deviceId].filter(Boolean)) {
      await call("DELETE", `/devices/${id}`, master, undefined, BASE, masterOwnerLogin.body?.sessionToken);
    }
    masterOwnerSess = masterOwnerLogin.body?.sessionToken as string;
    const mieNow = await call("GET", "/collections/inventory/mie", master);
    for (const [label, sess] of [["tanpa sesi", null], ["sesi kasir", cashierSession]] as const) {
      const price = await call("PUT", "/collections/inventory/mie", slave1, { sellPrice: 1 }, BASE, sess);
      check(`token kasir (${label}) tidak bisa mengubah harga → 403`, price.status === 403, price);
      const promo = await call("POST", "/collections/promos", slave1, { id: `promo-x-${label}`, name: "99%", value: 99 }, BASE, sess);
      check(`token kasir (${label}) tidak bisa membuat promo → 403`, promo.status === 403, promo);
      const promoSync = await call("POST", "/sync/push", slave1, {
        changes: [{ changeId: `c-promo-${label}`, entity: "promos", entityId: "p-sync", operation: "insert", payload: { value: 99 }, version: 1, originDeviceId: "x", changedAt: new Date().toISOString() }],
      }, BASE, sess);
      check(`token kasir (${label}) tidak bisa menulis promo lewat sync → ditolak`, promoSync.body?.rejected?.length === 1 && promoSync.body.acceptedChangeIds.length === 0, promoSync.body);
      // Stock adjustment from a cashier PC: any login verified by the master, stamped who + which PC.
      const stockSync = await call("POST", "/collections/stock_movements", slave1, { id: `mov-kasir-${label}`, _kind: "movement", type: "adjustment", itemId: "mie", quantity: 50, recordedBy: { accountId: "palsu" } }, BASE, sess);
      if (sess) {
        check(`token kasir (${label}) bisa menyesuaikan stok → 201, tercatat login & PC`, stockSync.status === 201 && stockSync.body?.originDeviceId === slave1Id && stockSync.body?.recordedBy?.deviceId === slave1Id && typeof stockSync.body?.recordedBy?.accountId === "string" && stockSync.body.recordedBy.accountId !== "palsu" && stockSync.body.recordedBy.role === "cashier", stockSync);
        const undo = await call("POST", "/collections/stock_movements", slave1, { id: `mov-kasir-${label}-undo`, _kind: "movement", type: "adjustment", itemId: "mie", quantity: -50 }, BASE, sess);
        check(`token kasir (${label}) mutasi stok koreksi → 201`, undo.status === 201, undo);
      } else {
        check(`token kasir (${label}) tanpa login tidak bisa menyesuaikan stok → 403 (harus tercatat siapa)`, stockSync.status === 403 && /wajib login/.test(String(stockSync.body?.message ?? "")), stockSync);
      }
      const movDel = await call("DELETE", `/collections/stock_movements/mov-kasir-${label}`, slave1, undefined, BASE, sess);
      check(`token kasir (${label}) tidak bisa menghapus mutasi stok → 403`, movDel.status === 403, movDel);
      const gr = await call("POST", "/collections/goods_receipts", slave1, { id: `gr-kasir-${label}`, number: `GR-K-${label}`, status: "posted", lines: [] }, BASE, sess);
      check(`token kasir (${label}) tidak bisa memposting GR → 403 dengan pesan jelas`, gr.status === 403 && /Admin, Pemilik, atau Manager/.test(String(gr.body?.message ?? "")), gr);
      const po = await call("POST", "/collections/purchase_orders/batch", slave1, { ops: [{ kind: "create", body: { id: `po-kasir-${label}`, number: `PO-K-${label}` } }] }, BASE, sess);
      check(`token kasir (${label}) tidak bisa membuat PO → 403`, po.status === 403, po);
      const vendor = await call("POST", "/collections/vendors", slave1, { id: `ven-kasir-${label}`, name: "Pemasok X" }, BASE, sess);
      check(`token kasir (${label}) tidak bisa menambah pemasok → 403`, vendor.status === 403, vendor);
      const newItem = await call("POST", "/collections/inventory/batch", slave1, { ops: [{ kind: "create", body: { id: `item-kasir-${label}`, sku: `KS-${label}`, name: "Barang baru", unit: "pcs", sellPrice: 1000 } }] }, BASE, sess);
      check(`token kasir (${label}) bisa menambah item baru → 201`, newItem.status === 201 && newItem.body?.results?.[0]?.ok === true, newItem);
      const overwrite = await call("POST", "/collections/inventory/batch", slave1, { ops: [{ kind: "create", body: { id: "mie", sku: "MIE", name: "Mie Rebus", unit: "pcs", sellPrice: 1 } }] }, BASE, sess);
      check(`token kasir (${label}) tidak bisa menimpa harga item lama lewat create → 403`, overwrite.status === 403, overwrite);
      const users = await call("GET", "/collections/auth_accounts", slave1, undefined, BASE, sess);
      check(`token kasir (${label}) tidak bisa membaca daftar user → 403`, users.status === 403, users);
      const oneUser = await call("GET", "/collections/auth_accounts/acc-owner", slave1, undefined, BASE, sess);
      check(`token kasir (${label}) tidak bisa membaca satu akun → 403`, oneUser.status === 403, oneUser);
      const audit = await call("GET", "/collections/audit_logs", slave1, undefined, BASE, sess);
      check(`token kasir (${label}) tidak bisa membaca audit log → 403`, audit.status === 403, audit);
    }
    const mieAfter = await call("GET", "/collections/inventory/mie", master);
    check("harga & qty Item Master tidak berubah oleh token kasir", mieAfter.body.sellPrice === mieNow.body.sellPrice && mieAfter.body.quantity === mieNow.body.quantity, mieAfter.body);
    const pulled = await call("GET", "/sync/pull?sinceCursor=0&limit=5000", slave1);
    const leaked = (pulled.body?.changes ?? []).filter((c: any) => c.entity === "auth_accounts" || c.entity === "audit_logs");
    check("sync pull kasir tidak membawa akun & audit log", pulled.status === 200 && leaked.length === 0, leaked.slice(0, 2));
    const member = await call("POST", "/collections/members", slave1, { id: "mem-1", name: "Budi", phone: "0812" });
    check("alur kasir: daftar member tetap bisa", member.status === 201, member);
    const memberUpd = await call("PUT", "/collections/members/mem-1", slave1, { points: 10 });
    check("alur kasir: update poin member tetap bisa", memberUpd.status === 200, memberUpd);
    const auditAdd = await call("POST", "/collections/audit_logs", slave1, { id: "audit-k1", action: "sale", module: "POS", entity: "TRX", details: "jual" });
    check("alur kasir: menambah audit log tetap bisa", auditAdd.status === 201, auditAdd);
    const auditResend = await call("POST", "/collections/audit_logs", slave1, { id: "audit-1", action: "hapus jejak", details: "x" });
    const audit1 = await call("GET", "/collections/audit_logs/audit-1", master);
    check("kirim ulang id audit lama dari slave tidak menimpa isinya", auditResend.status === 201 && audit1.body.details === "harga", { auditResend, audit1: audit1.body });
    const auditEdit = await call("PUT", "/collections/audit_logs/audit-1", slave1, { details: "x" }, BASE, ownerSession1);
    const audit1b = await call("GET", "/collections/audit_logs/audit-1", master);
    check("ubah audit log dari slave (bahkan manager) = no-op, isi tetap", auditEdit.status === 200 && audit1b.body.details === "harga", { auditEdit, audit1b: audit1b.body });
    const auditEditCashier = await call("PUT", "/collections/audit_logs/audit-1", slave1, { details: "y" });
    const audit1c = await call("GET", "/collections/audit_logs/audit-1", master);
    check("kasir slave PUT audit (sinkron UI) tidak error & tidak mengubah isi", auditEditCashier.status === 200 && audit1c.body.details === "harga", { auditEditCashier, audit1c: audit1c.body });
    const auditPush = await call("POST", "/sync/push", slave1, {
      changes: [
        { changeId: "c-audit-edit-1", entity: "audit_logs", entityId: "audit-1", operation: "update", payload: { details: "z" }, version: 99, originDeviceId: "x", changedAt: new Date().toISOString() },
        { changeId: "c-audit-del-1", entity: "audit_logs", entityId: "audit-1", operation: "delete", payload: {}, version: 100, originDeviceId: "x", changedAt: new Date().toISOString() },
      ],
    });
    const audit1d = await call("GET", "/collections/audit_logs/audit-1", master);
    check(
      "sync push slave: ubah audit = no-op diterima, hapus audit ditolak",
      auditPush.body?.acceptedChangeIds?.includes("c-audit-edit-1") && auditPush.body?.rejected?.some((r: any) => r.changeId === "c-audit-del-1") && audit1d.body.details === "harga" && !audit1d.body.deletedAt,
      { auditPush: auditPush.body, audit1d: audit1d.body },
    );
    const auditDel = await call("DELETE", "/collections/audit_logs/audit-1", slave1, undefined, BASE, ownerSession1);
    check("hapus audit log dari slave → 403", auditDel.status === 403, auditDel);
    const mgrPrice = await call("PUT", "/collections/inventory/teh", slave1, { sellPrice: 5500 }, BASE, ownerSession1);
    check("owner/manager login di slave tetap bisa ubah harga", mgrPrice.status === 200 && mgrPrice.body.sellPrice === 5500, mgrPrice);
    await call("PUT", "/collections/inventory/teh", master, { sellPrice: 5000 });
    // Purchasing on a cashier PC by owner/admin/manager: GR, PO, vendor, AP and GL all accepted.
    for (const [col, body] of [
      ["goods_receipts", { id: "gr-mgr-slave", number: "GR-M-1", status: "posted", lines: [] }],
      ["purchase_orders", { id: "po-mgr-slave", number: "PO-M-1" }],
      ["vendors", { id: "ven-mgr-slave", name: "Pemasok Baru" }],
      ["ap", { id: "ap-mgr-slave", _kind: "bill", amount: 1000 }],
      ["gl", { id: "gl-mgr-slave", memo: "GR-M-1" }],
    ] as const) {
      const res = await call("POST", `/collections/${col}`, slave1, body, BASE, ownerSession1);
      check(`owner/manager login di slave bisa memposting ${col}`, res.status === 201, res);
    }
    const grStamp = await call("GET", "/collections/goods_receipts/gr-mgr-slave", master);
    check("GR dari slave tercatat login & PC pembuatnya", grStamp.body?.recordedBy?.deviceId === slave1Id && typeof grStamp.body?.recordedBy?.accountId === "string", grStamp.body);
    const mgrAudit = await call("GET", "/collections/audit_logs", slave1, undefined, BASE, ownerSession1);
    check("owner/manager login di slave bisa membaca audit log", mgrAudit.status === 200 && Array.isArray(mgrAudit.body), mgrAudit.status);
    const stolen = await call("PUT", "/collections/inventory/teh", slave2, { sellPrice: 1 }, BASE, ownerSession1);
    check("sesi manager dari slave-1 tidak berlaku di slave-2", stolen.status === 403, stolen);
    const forgedSess = await call("PUT", "/collections/inventory/teh", slave1, { sellPrice: 1 }, BASE, "palsu-" + "x".repeat(40));
    check("token sesi palsu ditolak (level kasir)", forgedSess.status === 403, forgedSess);
    const masterStillWrites = await call("PUT", "/collections/inventory/teh", master, { name: "Teh Botol" });
    check("PC master tetap bisa menulis data induk", masterStillWrites.status === 200, masterStillWrites);
    // Sesi manager kedua → logout → tidak berlaku lagi.
    const v2 = await call("POST", "/auth/verify", slave1, { login: "owner", password: "rahasia123" });
    const s2tok = v2.body?.sessionToken as string;
    await call("POST", "/auth/logout", slave1, {}, BASE, s2tok);
    const afterLogout = await call("PUT", "/collections/inventory/teh", slave1, { sellPrice: 1 }, BASE, s2tok);
    check("sesi yang sudah logout tidak bisa dipakai", afterLogout.status === 403, afterLogout);
    // Role diturunkan di master → sesi lama langsung kehilangan hak manager.
    // Pakai akun admin kedua agar setelah owner diturunkan tetap ada sesi manager
    // untuk mengembalikan role (P1 #15).
    const a2Salt = randomBytes(16).toString("hex");
    const a2Hash = pbkdf2Sync("admin212345", Buffer.from(a2Salt, "utf8"), 100_000, 32, "sha256").toString("hex");
    await call(
      "POST",
      "/collections/auth_accounts",
      master,
      {
        id: "acc-admin2",
        email: "admin2@toko.id",
        username: "admin2",
        name: "Admin 2",
        role: "admin",
        salt: a2Salt,
        hash: a2Hash,
      },
      BASE,
      masterOwnerSess,
    );
    const admin2Login = await call("POST", "/auth/verify", master, { login: "admin2", password: "admin212345" });
    const admin2Sess = admin2Login.body?.sessionToken as string;
    const v3 = await call("POST", "/auth/verify", slave1, { login: "owner", password: "rahasia123" });
    await call("PUT", "/collections/auth_accounts/acc-owner", master, { role: "cashier" }, BASE, admin2Sess);
    const demoted = await call("PUT", "/collections/inventory/teh", slave1, { sellPrice: 1 }, BASE, v3.body?.sessionToken);
    check("role diturunkan → sesi lama tidak lagi bisa ubah harga", demoted.status === 403, demoted);
    await call("PUT", "/collections/auth_accounts/acc-owner", master, { role: "superadmin" }, BASE, admin2Sess);
    await refreshMasterOwnerSession();
    const preflightHeaders =
      "x-db-epoch,content-type,x-device-token,x-user-session";
    for (const origin of ["http://tauri.localhost", "https://tauri.localhost"] as const) {
      const pre = await fetch(`${BASE}/collections/inventory/teh`, {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "GET",
          "access-control-request-headers": preflightHeaders,
        },
      });
      const allow = pre.headers.get("access-control-allow-headers") ?? "";
      check(
        `CORS preflight ${origin} mengizinkan x-db-epoch (+ content-type,x-device-token,x-user-session)`,
        pre.status < 300 &&
          /x-db-epoch/i.test(allow) &&
          /content-type/i.test(allow) &&
          /x-device-token/i.test(allow) &&
          /x-user-session/i.test(allow),
        { status: pre.status, allow },
      );
    }
    const sess = await call("GET", "/collections/_user_sessions", master);
    check("koleksi sesi internal tertutup", sess.status === 403, sess);

    console.log("Mutasi stok back office → qty master (E06)");
    await call("POST", "/collections/inventory", master, {
      id: "beras", name: "Beras 5kg", sku: "BERAS", unit: "pcs", sellPrice: 70000, quantity: 10, conversions: [],
    });
    const mv = (id: string, type: string, quantity: number, extra: Record<string, unknown> = {}) => ({
      id, _kind: "movement", date: "2026-10-28", type, itemId: "beras", sku: "BERAS", name: "Beras 5kg", unit: "pcs",
      quantity, fromLocationId: "", toLocationId: "warehouse", locationId: "warehouse", refNumber: "GR-0001", transferId: "gr-1", ...extra,
    });
    const qtyOf = async (id: string) => (await call("GET", `/collections/inventory/${id}`, master)).body?.quantity;
    const gr = await call("POST", "/collections/stock_movements", master, mv("mov-gr-1", "purchase_in", 24));
    check("posting GR (purchase_in) menambah qty master", gr.status === 201 && (await qtyOf("beras")) === 34, await qtyOf("beras"));
    const grAgain = await call("POST", "/collections/stock_movements", master, mv("mov-gr-1", "purchase_in", 24));
    check("kirim ulang mutasi yang sama tidak menambah dua kali", grAgain.status === 201 && (await qtyOf("beras")) === 34, await qtyOf("beras"));
    const grPut = await call("PUT", "/collections/stock_movements/mov-gr-1", master, { quantity: 99 });
    check("ubah baris mutasi lama tidak menerapkan ulang stok", grPut.status === 200 && (await qtyOf("beras")) === 34, await qtyOf("beras"));
    const curBeras = await call("GET", "/collections/inventory/beras", master);
    const adjPush = await call("POST", "/sync/push", master, {
      changes: [
        { changeId: "c-adj-1", entity: "stock_movements", entityId: "mov-adj-1", operation: "insert",
          payload: mv("mov-adj-1", "adjustment", -4, { refNumber: "ADJ-1" }), version: 1, originDeviceId: "x", changedAt: new Date().toISOString() },
        { changeId: "c-adj-1", entity: "stock_movements", entityId: "mov-adj-1", operation: "insert",
          payload: mv("mov-adj-1", "adjustment", -4, { refNumber: "ADJ-1" }), version: 1, originDeviceId: "x", changedAt: new Date().toISOString() },
      ],
    });
    check("penyesuaian (signed) lewat sync push mengurangi qty sekali", adjPush.status === 201 && (await qtyOf("beras")) === 30, { adj: adjPush.body, qty: await qtyOf("beras") });
    const afterAdj = await call("GET", "/collections/inventory/beras", master);
    check("versi item naik & tersebar (sync_log)", afterAdj.body.version > curBeras.body.version, afterAdj.body);
    await call("POST", "/collections/stock_movements", master, mv("mov-grrev-1", "purchase_out", 24));
    check("reverse GR (purchase_out) mengurangi qty", (await qtyOf("beras")) === 6, await qtyOf("beras"));
    await call("POST", "/collections/stock_movements", master, mv("mov-tr-1", "transfer_in", 5));
    await call("POST", "/collections/stock_movements", master, { ...mv("trf-1", "transfer_in", 5), _kind: "transfer" });
    check("transfer antar lokasi tidak mengubah stok global", (await qtyOf("beras")) === 6, await qtyOf("beras"));
    const orphan = await call("POST", "/collections/stock_movements", master, { ...mv("mov-orphan", "purchase_in", 3), itemId: "tidak-ada" });
    check("mutasi untuk item tak dikenal diterima tanpa merusak stok", orphan.status === 201, orphan);
    const qtyOverwrite = await call("PUT", "/collections/inventory/beras", master, { quantity: 500, name: "Beras 5 kg" });
    check("snapshot klien tetap tidak bisa menimpa qty", qtyOverwrite.body.quantity === 6, qtyOverwrite.body);
    const ledger = await call("GET", "/collections/_stock_ledger", master);
    check("ledger mutasi internal tidak terbuka lewat REST", ledger.status === 403, ledger);

    console.log("User, PIN & approval (B10)");
    const mgr = await call("POST", "/pos/users", slave1, { username: "kasir1", name: "Kasir 1", role: "manager", pin: "1111" });
    check("slave tidak bisa mendaftar sebagai manager", mgr.status === 403, mgr);
    const sup = await call("POST", "/pos/users", master, { username: "spv", name: "Supervisor", role: "supervisor", pin: "9999" }, BASE, masterOwnerSess);
    check("master mendaftarkan supervisor", sup.status === 201, sup);
    const k1NoAuth = await call("POST", "/pos/users", slave1, { username: "kasir1", name: "Kasir 1", role: "cashier", pin: "1111" });
    check("slave tanpa sesi/approval tidak bisa mendaftar user kasir baru", k1NoAuth.status === 403, k1NoAuth);
    const k1BadPin = await call("POST", "/pos/users", slave1, { username: "kasir1", name: "Kasir 1", role: "cashier", pin: "1111", approverUsername: "spv", approverPin: "0000" });
    check("PIN penyetuju salah ditolak", k1BadPin.status === 403, k1BadPin);
    const k1 = await call("POST", "/pos/users", slave1, { username: "kasir1", name: "Kasir 1", role: "cashier", pin: "1111", approverUsername: "spv", approverPin: "9999" });
    check("slave + PIN supervisor bisa mendaftar kasir baru", k1.status === 201, k1);
    const kMgr = await call("POST", "/pos/users", slave1, { username: "kasir5", name: "Kasir 5", role: "cashier", pin: "5555" }, BASE, ownerLogin.body?.sessionToken);
    check("slave dengan sesi owner/manager bisa mendaftar kasir baru", kMgr.status === 201, kMgr);
    const kSelf = await call("POST", "/pos/users", slave1, { username: "kasirweb", name: "Kasir Web", role: "cashier", pin: "4444" }, BASE, cashierSession);
    check("kasir login mengatur PIN akunnya sendiri (akun sudah ada)", kSelf.status === 201, kSelf);
    const kOther = await call("POST", "/pos/users", slave1, { username: "kasir7", name: "Kasir 7", role: "cashier", pin: "7777" }, BASE, cashierSession);
    check("sesi kasir tidak bisa membuat user lain", kOther.status === 403, kOther);
    const own = await call("POST", "/pos/users", master, { username: "owner", name: "Owner", role: "owner", pin: "4321" }, BASE, masterOwnerSess);
    check("master mendaftarkan owner", own.status === 201, own);
    const overwrite = await call("POST", "/pos/users", slave2, { username: "owner", name: "Owner", role: "owner", pin: "0000" });
    check("slave tidak bisa mengganti PIN owner", overwrite.status === 403, overwrite);
    const ownPin = await call("POST", "/pos/users", slave1, { username: "kasir1", name: "Kasir 1", role: "manager", pin: "2222", currentPin: "1111" });
    check("kasir ganti PIN sendiri dengan PIN lama; role tetap cashier", ownPin.status === 201 && ownPin.body.role === "cashier", ownPin);
    const selfApprove = await call("POST", "/pos/approvals/verify", slave1, {
      action: "refundSale",
      targetId: "x",
      approverUsername: "spv",
      pin: "9999",
      requestedByUsername: "spv",
    });
    check("self-approval ditolak", selfApprove.status === 403, selfApprove);
    const cashierApprove = await call("POST", "/pos/approvals/verify", slave1, {
      action: "refundSale",
      targetId: "x",
      approverUsername: "kasir1",
      pin: "2222",
      requestedByUsername: "kasir2",
    });
    check("kasir tidak bisa menyetujui", cashierApprove.status === 401, cashierApprove);

    console.log("Shift & register (B14/B16/B26)");
    const sh1 = await call("POST", "/pos/shifts/open", slave1, {
      id: "shift-1",
      registerCode: reg1,
      cashierUsername: "kasir1",
      cashierName: "Kasir 1",
      openingCash: 100000,
    });
    check("slave-1 buka shift di registernya", sh1.status === 201, sh1);
    const sh1Retry = await call("POST", "/pos/shifts/open", slave1, {
      id: "shift-1",
      registerCode: reg1,
      cashierUsername: "kasir1",
      cashierName: "Kasir 1",
      openingCash: 100000,
    });
    check("buka shift idempoten untuk retry outbox", sh1Retry.status === 201 && sh1Retry.body.id === "shift-1", sh1Retry);
    const steal = await call("POST", "/pos/shifts/open", slave2, {
      id: "shift-x",
      registerCode: reg1,
      cashierUsername: "kasir2",
      cashierName: "Kasir 2",
      openingCash: 0,
    });
    check("slave-2 tidak bisa memakai register slave-1", steal.status === 403, steal);
    // Storage slave direset → shift lokal baru dengan id lain: master menjawab 409 terstruktur
    // berisi shift aktif agar klien melanjutkan shift itu (bukan shift yatim + dead-letter).
    const reset = await call("POST", "/pos/shifts/open", slave1, {
      id: "shift-1-reset",
      registerCode: reg1,
      cashierUsername: "kasir1",
      cashierName: "Kasir 1",
      openingCash: 75000,
    });
    check(
      "buka shift ganda di register → 409 REGISTER_SHIFT_OPEN + shift aktif",
      reset.status === 409 &&
        reset.body?.code === "REGISTER_SHIFT_OPEN" &&
        reset.body?.activeShift?.id === "shift-1" &&
        reset.body?.activeShift?.cashierUsername === "kasir1" &&
        reset.body?.activeShift?.openingCash === 100000,
      reset,
    );
    const summary0 = await call("GET", "/pos/shifts/shift-1/summary", slave1);
    check(
      "ringkasan shift master untuk melanjutkan shift",
      summary0.status === 200 && summary0.body?.shift?.id === "shift-1" && summary0.body?.expectedCash === 100000 && summary0.body?.transactionCount === 0,
      summary0,
    );
    const summaryMissing = await call("GET", "/pos/shifts/nope/summary", slave1);
    check("ringkasan shift tak dikenal → 404", summaryMissing.status === 404, summaryMissing);
    const sh2 = await call("POST", "/pos/shifts/open", slave2, {
      id: "shift-2",
      registerCode: reg2,
      cashierUsername: "kasir2",
      cashierName: "Kasir 2",
      openingCash: 50000,
    });
    check("slave-2 buka shift di registernya", sh2.status === 201, sh2);

    const noShift = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: null, no: "0001", lines: [line("mie", 1, 3500)] }));
    check("penjualan tanpa shift ditolak", noShift.status === 400, noShift);
    const otherReg = await call("POST", "/pos/sales", slave1, sale({ register: reg2, shiftId: "shift-2", no: "0002", lines: [line("mie", 1, 3500)] }));
    check("penjualan ke register/shift perangkat lain ditolak", otherReg.status === 403, otherReg);

    console.log("Validasi penjualan (B15/B19/B21)");
    const karton = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0003", lines: [line("mie", 1, 3500, "karton")] }));
    check("satuan tak dikenal ditolak", karton.status === 400, karton);
    const cheap = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0004", lines: [line("mie", 1, 1, "dus")] }));
    check(
      "harga di bawah master tanpa override tetap masuk + review (nota sudah dibayar)",
      cheap.status === 201 && cheap.body?.reviewRequired === true &&
        (cheap.body?.reviewReasons ?? []).some((r: string) => String(r).startsWith("harga-di-bawah-master")),
      cheap.body ?? cheap,
    );
    const totalTamper = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0005", lines: [line("mie", 1, 3500)], total: 1 }));
    check("total klien yang dimanipulasi ditolak", totalTamper.status === 422, totalTamper);
    const lineTamper = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0006", lines: [{ ...line("mie", 2, 3500), lineTotal: 1 }], total: 1 }));
    check("lineTotal ≠ qty × harga ditolak", lineTamper.status === 422, lineTamper);
    const zeroQty = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0007", lines: [line("mie", 0, 3500)] }));
    check("qty 0 ditolak", zeroQty.status === 400, zeroQty);

    const dus = await call(
      "POST",
      "/pos/sales",
      slave1,
      sale({ register: reg1, shiftId: "shift-1", no: "0008", lines: [line("mie", 1, 130000, "dus", { baseQuantity: 500 })], tax: 14300, total: 144300 }),
    );
    const mieAfterDus = await call("GET", "/collections/inventory/mie", master);
    check("1 dus memotong 40 pcs (baseQuantity klien diabaikan)", dus.status === 201 && mieAfterDus.body.quantity === 20, { s: dus.status, q: mieAfterDus.body.quantity, b: dus.body });
    const frac = await call(
      "POST",
      "/pos/sales",
      slave1,
      sale({ register: reg1, shiftId: "shift-1", no: "0009", lines: [line("mie", 1, 3500)], tax: 385, total: 3885.4 }),
    );
    check("total disimpan bulat Rupiah", frac.status === 201 && frac.body.total === 3885, frac.body?.total ?? frac);

    console.log("Stok tidak negatif & konsistensi multi-slave");
    const burst: Promise<Res>[] = [];
    for (let i = 0; i < 20; i++) {
      const s = i % 2 === 0 ? slave1 : slave2;
      const reg = i % 2 === 0 ? reg1 : reg2;
      const shift = i % 2 === 0 ? "shift-1" : "shift-2";
      burst.push(call("POST", "/pos/sales", s, sale({ register: reg, shiftId: shift, no: `1${String(i).padStart(3, "0")}`, lines: [line("teh", 1, 5000)] })));
    }
    const burstRes = await Promise.all(burst);
    const tehAfter = await call("GET", "/collections/inventory/teh", master);
    check("20 penjualan paralel dari 2 slave: stok 30 → 10 tepat", burstRes.every((r) => r.status === 201) && tehAfter.body.quantity === 10, { q: tehAfter.body.quantity, st: burstRes.map((r) => r.status) });
    const over = await call("POST", "/pos/sales", slave2, sale({ register: reg2, shiftId: "shift-2", no: "2001", lines: [line("teh", 15, 5000)] }));
    const tehOver = await call("GET", "/collections/inventory/teh", master);
    check("E09: jual melebihi stok (default): stok tercatat minus -5 dan ditandai review", over.status === 201 && tehOver.body.quantity === -5 && over.body.reviewRequired === true, { q: tehOver.body.quantity, r: over.body?.reviewReasons });
    const exc = await call("GET", "/pos/exceptions", master);
    check("selisih stok tercatat di pos_exceptions", Array.isArray(exc.body) && exc.body.some((e: any) => e.type === "stock-shortage" && e.shortBy === 5 && e.recordedNegative === true), exc.body);
    const posMv = await call("GET", "/collections/stock_movements", master);
    const mvRows: any[] = Array.isArray(posMv.body) ? posMv.body : posMv.body?.items ?? [];
    const saleMv = mvRows.find((r) => r.id === "pos-sale-2001-0");
    check("E10: penjualan POS menulis stock_movements sales_out", saleMv?.type === "sales_out" && saleMv.quantity === 15 && saleMv.itemId === "teh" && saleMv.refNumber, saleMv ?? mvRows.map((r) => r.id));
    const posLedger = await call("GET", "/collections/_stock_ledger/pos-sale-2001-0", master);
    const tehAfterMv = await call("GET", "/collections/inventory/teh", master);
    check("E10: baris mutasi POS tidak diterapkan dua kali", tehAfterMv.body.quantity === -5, { q: tehAfterMv.body.quantity, l: posLedger.status });
    const replay = await call("POST", "/sync/push", master, { changes: [{ changeId: "replay-mv", entity: "stock_movements", entityId: "pos-sale-2001-0", operation: "upsert", payload: { ...saleMv, notes: "replay" }, version: (saleMv?.version ?? 1) + 1, originDeviceId: "x", changedAt: new Date().toISOString() }] });
    const tehReplay = await call("GET", "/collections/inventory/teh", master);
    check("E10: replay mutasi POS via sync tidak memotong stok lagi", tehReplay.body.quantity === -5, { s: replay.status, q: tehReplay.body.quantity });
    const settings = await call("PUT", "/pos/settings", slave1, { allowNegativeStock: false });
    check("slave tidak bisa mengubah pengaturan stok negatif", settings.status === 403, settings);
    await call("PUT", "/pos/settings", master, { allowNegativeStock: false }, BASE, masterOwnerSess);
    const clamp = await call("POST", "/pos/sales", slave2, sale({ register: reg2, shiftId: "shift-2", no: "2002", lines: [line("teh", 2, 5000)] }));
    const tehClamp = await call("GET", "/collections/inventory/teh", master);
    check("stok negatif dimatikan master: stok tidak turun lagi (-5) + review", tehClamp.body.quantity === -5 && clamp.body.reviewRequired === true, { q: tehClamp.body.quantity });
    await call("PUT", "/pos/settings", master, { allowNegativeStock: true }, BASE, masterOwnerSess);

    console.log("Kebijakan toko default longgar (r8)");
    const defaults = await call("GET", "/pos/settings", slave1);
    check(
      "default: toleransi/ambang/batas kas unset, void/refund tanpa approval wajib, stok minus boleh",
      defaults.status === 200 && defaults.body.cashVarianceTolerance === null && defaults.body.cashOutApprovalThreshold === null &&
        defaults.body.cashMovementMax === null && defaults.body.blockCashOutOverDrawer === false &&
        defaults.body.voidStrictOrigin === false && defaults.body.requireApprovalVoidRefund === false && defaults.body.allowNegativeStock === true,
      defaults.body,
    );
    // Bagian berikut menguji MODE KETAT (diaktifkan owner dari master).
    const strictOn = await call("PUT", "/pos/settings", master, { requireApprovalVoidRefund: true, voidStrictOrigin: true, cashVarianceTolerance: 5000 }, BASE, masterOwnerSess);
    check("owner mengaktifkan mode ketat dari master", strictOn.status === 200 && strictOn.body.requireApprovalVoidRefund === true && strictOn.body.cashVarianceTolerance === 5000, strictOn.body);

    console.log("Void/refund (B13/B24)");
    const voidNoApproval = await call("POST", "/pos/sales/sale-0008/status", slave2, { status: "voided" });
    check("void tanpa approval dari slave ditolak", voidNoApproval.status === 403, voidNoApproval);
    const appr = await call("POST", "/pos/approvals/verify", slave1, {
      action: "refundSale",
      targetId: "sale-0008",
      approverUsername: "spv",
      pin: "9999",
      requestedByUsername: "kasir1",
    });
    check("approval supervisor dari master", appr.status === 201, appr);
    const wrongTarget = await call("POST", "/pos/sales/sale-0009/status", slave1, { status: "voided", approvalId: appr.body.approvalId });
    check("approval untuk penjualan lain ditolak", wrongTarget.status === 400, wrongTarget);
    const voided = await call("POST", "/pos/sales/sale-0008/status", slave1, { status: "voided", approvalId: appr.body.approvalId });
    const mieAfterVoid = await call("GET", "/collections/inventory/mie", master);
    check("void dengan approval berhasil & stok kembali +40 (19 → 59)", voided.status === 201 && mieAfterVoid.body.quantity === 59, { s: voided.status, q: mieAfterVoid.body.quantity });
    const voidMv = await call("GET", "/collections/stock_movements/pos-sale-0008-voided-0", master);
    check("E10: void menulis stock_movements sales_return_in", voidMv.body?.type === "sales_return_in" && voidMv.body?.quantity === 40, voidMv.body);
    const back = await call("POST", "/pos/sales/sale-0008/status", master, { status: "completed" });
    check("status void tidak bisa kembali ke completed", back.status === 400, back);
    const flip = await call("POST", "/pos/sales/sale-0008/status", master, { status: "refunded" });
    check("status void final (tidak bisa jadi refunded)", flip.status === 409, flip);
    const reuseAppr = await call("POST", "/pos/sales/sale-0009/status", slave1, { status: "voided", approvalId: appr.body.approvalId });
    check("approval sekali pakai", reuseAppr.status === 409 || reuseAppr.status === 400, reuseAppr);

    console.log("Void/refund lintas register (E11)");
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0111", lines: [line("mie", 1, 3500)], extra: { id: "sale-0111" } }));
    const apprX = await call("POST", "/pos/approvals/verify", slave2, { action: "refundSale", targetId: "sale-0111", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir2" });
    const crossVoid = await call("POST", "/pos/sales/sale-0111/status", slave2, { status: "voided", approvalId: apprX.body?.approvalId });
    check("void nota register lain ditolak walau ada PIN supervisor (E11)", crossVoid.status === 403 && /register asal/.test(crossVoid.body?.message ?? ""), crossVoid);
    const crossRefund = await call("POST", "/pos/sales/sale-0111/status", slave2, { status: "refunded", approvalId: apprX.body?.approvalId, refundShiftId: "shift-2" });
    check(
      "refund nota register lain ditolak selama shift asal masih berjalan (r8)",
      crossRefund.status === 403 && /register asal/.test(crossRefund.body?.message ?? ""),
      crossRefund,
    );
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0112", lines: [line("mie", 1, 3500)], extra: { id: "sale-0112", paymentMethod: "card", tendered: 3500 } }));
    const apprY = await call("POST", "/pos/approvals/verify", slave2, { action: "refundSale", targetId: "sale-0112", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir2" });
    const stealDrawer = await call("POST", "/pos/sales/sale-0112/status", slave2, { status: "refunded", approvalId: apprY.body?.approvalId, refundShiftId: "shift-1" });
    check("refund tidak bisa memakai laci (shift) perangkat lain", stealDrawer.status === 403, stealDrawer);

    console.log("Void saat master tak terjangkau (approval PIN lokal)");
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "0077", lines: [line("mie", 1, 3500)], extra: { id: "sale-0077" } }));
    const offBad = await call("POST", "/pos/sales/sale-0077/status", slave1, { status: "voided", offlineApproval: { approverUsername: "kasir1", reason: "x" } });
    check("approval offline oleh kasir (bukan supervisor) ditolak", offBad.status === 403, offBad.status);
    const offRefund = await call("POST", "/pos/sales/sale-0077/status", slave1, { status: "refunded", offlineApproval: { approverUsername: "spv", reason: "x" } });
    check("refund offline (uang keluar) tetap wajib approval master", offRefund.status === 403, offRefund.status);
    const offVoid = await call("POST", "/pos/sales/sale-0077/status", slave1, { status: "voided", offlineApproval: { approverUsername: "spv", reason: "Salah scan", approvedAt: new Date().toISOString() } });
    const offEx = await call("GET", "/pos/exceptions", master);
    check(
      "void offline dengan PIN supervisor lokal diterima (tidak ke antrean gagal) + ditandai review & exception",
      offVoid.status === 201 && offVoid.body.status === "voided" && offVoid.body.reviewRequired === true &&
        (offVoid.body.reviewReasons ?? []).includes("approval-offline-lokal") &&
        (offEx.body ?? []).some((e: any) => e.type === "action-offline-unverified" && e.targetId === "sale-0077"),
      { s: offVoid.status, reasons: offVoid.body?.reviewReasons },
    );

    console.log("Kas masuk/keluar tercatat di master");
    const cin = await call("POST", "/pos/shifts/shift-1/cash-movements", slave1, { id: "mv-1", kind: "cash-in", amount: 20000, reason: "Tambah modal", actorUsername: "kasir1" });
    const cinRetry = await call("POST", "/pos/shifts/shift-1/cash-movements", slave1, { id: "mv-1", kind: "cash-in", amount: 20000, reason: "Tambah modal", actorUsername: "kasir1" });
    const cout = await call("POST", "/pos/shifts/shift-1/cash-movements", slave1, { id: "mv-2", kind: "cash-out", amount: 5000, reason: "Beli plastik", actorUsername: "kasir1" });
    check("kas masuk/keluar diterima & idempoten", cin.status === 201 && cinRetry.status === 201 && cout.status === 201, { cin, cout });
    const foreignMove = await call("POST", "/pos/shifts/shift-1/cash-movements", slave2, { id: "mv-3", kind: "cash-out", amount: 99999, reason: "x" });
    check("perangkat lain tidak bisa mencatat kas di shift ini", foreignMove.status === 403, foreignMove);
    const badMove = await call("POST", "/pos/shifts/shift-1/cash-movements", slave1, { id: "mv-4", kind: "cash-out", amount: -5, reason: "x" });
    check("nominal kas negatif ditolak", badMove.status === 400, badMove);

    console.log("Tutup shift (B14)");
    const noCloser = await call("POST", "/pos/shifts/shift-1/close", slave1, { countedCash: 0, expectedCash: 1, variance: 0 });
    check("tutup shift tanpa closedByUsername ditolak", noCloser.status === 400, noCloser);
    const otherCashier = await call("POST", "/pos/shifts/shift-1/close", slave1, { countedCash: 0, closedByUsername: "kasir2" });
    check("kasir lain tidak bisa menutup shift", otherCashier.status === 409, otherCashier);
    const otherDevice = await call("POST", "/pos/shifts/shift-1/close", slave2, { countedCash: 0, closedByUsername: "kasir1" });
    check("perangkat lain tidak bisa menutup shift", otherDevice.status === 409, otherDevice);
    const forceNoAppr = await call("POST", "/pos/shifts/shift-1/close", slave2, { countedCash: 0, closedByUsername: "spv", forceClose: true, forceClosePin: "9999" });
    check("force-close dari perangkat lain wajib approval master", forceNoAppr.status === 403, forceNoAppr);
    const closed = await call("POST", "/pos/shifts/shift-1/close", slave1, { countedCash: 103885, expectedCash: 1, variance: 0, closedByUsername: "kasir1" });
    // kas: 100000 + 3885 (0009) + 10×5000 (teh) ; 0008 di-void
    // + kas masuk 20000 − kas keluar 5000
    // + 3500 (0111 tunai: refund lintas register ditolak selama shift asal berjalan)
    // +1 dari nota 0004 (harga di bawah master, tetap diterima)
    const expected = 100000 + 3885 + 50000 + 20000 - 5000 + 3500 + 1;
    check("expectedCash dihitung server", closed.status === 201 && closed.body.expectedCash === expected && closed.body.variance === 103885 - expected && closed.body.clientExpectedCash === 1, closed.body);
    const excAfterClose = await call("GET", "/pos/exceptions", master);
    const varExc = (excAfterClose.body as any[]).find((e) => e.type === "cash-variance" && e.shiftId === "shift-1");
    check("E16: selisih kas di atas toleransi → exception cash-variance (format Rupiah)", varExc?.variance === 103885 - expected && varExc?.tolerance === 5000 && /Rp 68\.501/.test(varExc?.message ?? ""), varExc ?? excAfterClose.body);
    const apprAfter = await call("POST", "/pos/approvals/verify", slave2, { action: "refundSale", targetId: "sale-0111", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir2" });
    const refundAfterClose = await call("POST", "/pos/sales/sale-0111/status", slave2, { status: "refunded", approvalId: apprAfter.body?.approvalId, refundShiftId: "shift-2" });
    check("setelah shift asal ditutup, refund nota register lain diizinkan; uang dari laci register pembayar", refundAfterClose.status === 201 && refundAfterClose.body?.refundedInShiftId === "shift-2", refundAfterClose);
    const afterClose = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "3001", completedAt: new Date(Date.parse(closed.body.closedAt) + 11 * 60_000).toISOString(), lines: [line("mie", 1, 3500)] }));
    check(
      "nota sudah dibayar tetap masuk walau shift sudah tertutup",
      afterClose.status === 201 && afterClose.body?.reviewRequired === true &&
        (afterClose.body?.reviewReasons ?? []).includes("nota-offline-shift-sudah-tutup"),
      afterClose.body ?? afterClose,
    );
    const offlineBeforeClose = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-1", no: "3002", completedAt: new Date(Date.parse(closed.body.closedAt) - 60_000).toISOString(), lines: [line("mie", 1, 3500)] }));
    check("nota offline yang selesai sebelum tutup shift tetap tersimpan", offlineBeforeClose.status === 201 && offlineBeforeClose.body?.reviewRequired === true, offlineBeforeClose);

    console.log("Hapus Item Master hanya dari master (B06)");
    const slaveDel = await call("DELETE", "/collections/inventory/teh", slave1);
    const slaveSoftDel = await call("PUT", "/collections/inventory/teh", slave1, { deletedAt: new Date().toISOString() });
    const slaveSyncDel = await call("POST", "/sync/push", slave1, { changes: [{ changeId: "del-teh", entity: "inventory", entityId: "teh", operation: "delete", payload: {}, version: 9999, originDeviceId: "x", changedAt: new Date().toISOString() }] });
    const tehStill = await call("GET", "/collections/inventory/teh", master);
    check(
      "slave tidak bisa menghapus item (DELETE / soft-delete / sync)",
      slaveDel.status === 403 && slaveSoftDel.status === 403 && (slaveSyncDel.body?.rejected ?? []).length === 1 && !tehStill.body?.deletedAt,
      { del: slaveDel.status, soft: slaveSoftDel.status, sync: slaveSyncDel.body, teh: tehStill.body?.deletedAt },
    );

    console.log("Nomor struk ganda (B18)");
    const dupA = await call("POST", "/pos/sales", slave2, sale({ register: reg2, shiftId: "shift-2", no: "7001", lines: [line("teh", 1, 5000)] }));
    const dupB = await call("POST", "/pos/sales", slave2, sale({ register: reg2, shiftId: "shift-2", no: "7001", lines: [line("teh", 1, 5000)], extra: { id: "sale-7001-reinstall" } }));
    check(
      "nomor struk ganda tetap diterima (tidak hilang ke dead-letter) dengan sufiks + review",
      dupA.status === 201 && dupB.status === 201 && dupB.body.saleNo !== dupA.body.saleNo && dupB.body.originalSaleNo === dupA.body.saleNo && dupB.body.reviewRequired === true,
      { a: dupA.body?.saleNo ?? dupA, b: dupB.body?.saleNo ?? dupB },
    );
    const dupRetry = await call("POST", "/pos/sales", slave2, sale({ register: reg2, shiftId: "shift-2", no: "7001", lines: [line("teh", 1, 5000)], extra: { id: "sale-7001-reinstall" } }));
    check("retry penjualan bernomor ganda tetap idempoten", dupRetry.status === 201 && dupRetry.body.saleNo === dupB.body.saleNo, dupRetry.body?.saleNo ?? dupRetry);

    console.log("Sync pull tanpa rahasia");
    const pull = await call("GET", "/sync/pull?sinceCursor=0", slave2);
    const leaks = (pull.body?.changes ?? []).filter((c: any) => c.payload && ("pinHash" in c.payload || "hash" in c.payload));
    check("pull slave tidak memuat pinHash/hash", pull.status === 200 && leaks.length === 0, leaks.slice(0, 2));
    check("perubahan pos_* tercatat di sync_log", (pull.body?.changes ?? []).some((c: any) => c.entity === "pos_sales"));

    console.log("Paginasi API (B31)");
    const page1 = await fetch(`${BASE}/pos/sales?limit=2&offset=0`, { headers: { "x-device-token": master } });
    const page1Rows = (await page1.json()) as any[];
    const totalSales = Number(page1.headers.get("x-total-count"));
    const page2 = (await call("GET", "/pos/sales?limit=2&offset=2", master)).body as any[];
    check(
      "GET /pos/sales berhalaman, terbaru dulu, X-Total-Count",
      page1.status === 200 && page1Rows.length === 2 && totalSales > 4 && page2.length === 2 && page1Rows[0].id !== page2[0].id &&
        String(page1Rows[0].updatedAt) >= String(page1Rows[1].updatedAt),
      { total: totalSales, p1: page1Rows.map((r) => r.id), p2: page2.map((r: any) => r.id) },
    );
    const digest = await call("GET", `/pos/sales/digest?registerCode=${encodeURIComponent(reg1)}`, slave1);
    check(
      "digest register: jumlah dan nominal tanpa mengunduh seluruh arsip",
      digest.status === 200 && digest.body.count >= 1 && typeof digest.body.nominal === "number" && digest.body.partial === false,
      digest.body,
    );
    const invPage = await fetch(`${BASE}/collections/inventory?search=TEH&limit=1`, { headers: { "x-device-token": master } });
    const invRows = (await invPage.json()) as any[];
    check(
      "GET /collections berhalaman + search di SQL + X-Total-Count",
      invPage.status === 200 && invRows.length === 1 && invRows[0].id === "teh" && invPage.headers.get("x-total-count") === "1",
      { n: invRows.length, total: invPage.headers.get("x-total-count") },
    );
    const pull1 = await call("GET", "/sync/pull?sinceCursor=0&limit=1", slave1);
    const pull2 = await call("GET", `/sync/pull?sinceCursor=${pull1.body?.nextCursor}&limit=1`, slave1);
    check(
      "sync/pull berhalaman (limit + hasMore + cursor maju)",
      pull1.body?.changes?.length === 1 && pull1.body?.hasMore === true && Number(pull2.body?.nextCursor) > Number(pull1.body?.nextCursor),
      { a: pull1.body?.nextCursor, b: pull2.body?.nextCursor, more: pull1.body?.hasMore },
    );

    console.log("Refresh harga/stok berkala (pull per koleksi)");
    const liveCur = await call("GET", "/sync/cursor", slave1);
    await call("PUT", "/collections/inventory/teh", master, { sellPrice: 5500 });
    await call("POST", "/collections/customers", master, { id: "cust-refresh", name: "X" });
    const live = await call("GET", `/sync/pull?sinceCursor=${liveCur.body?.cursor}&entities=inventory,promos`, slave1);
    const liveEntities = new Set((live.body?.changes ?? []).map((c: any) => c.entity));
    check(
      "GET /sync/cursor + pull ?entities= hanya koleksi diminta, harga baru ikut",
      liveCur.status === 200 && live.status === 200 && liveEntities.size === 1 && liveEntities.has("inventory") &&
        live.body.changes.some((c: any) => c.entityId === "teh" && c.payload?.sellPrice === 5500),
      { cursor: liveCur.body, entities: [...liveEntities] },
    );
    const idle = await call("GET", `/sync/pull?sinceCursor=${live.body?.nextCursor}&entities=promos`, slave1);
    const idle2 = await call("GET", `/sync/pull?sinceCursor=${live.body?.nextCursor}&entities=inventory`, slave1);
    check(
      "cursor maju melewati baris tersaring (tanpa pindai ulang)",
      idle.body?.changes?.length === 0 && Number(idle.body?.nextCursor) >= Number(live.body?.nextCursor) && idle2.body?.changes?.length === 0,
      { a: live.body?.nextCursor, b: idle.body?.nextCursor },
    );

    console.log("Retur per baris (B24)");
    for (const [id, price] of [["ret-a", 3500], ["ret-b", 5000]] as const) {
      await call("POST", "/collections/inventory", master, { id, sku: id.toUpperCase(), name: id, quantity: 100, sellPrice: price, unit: "pcs" });
    }
    await call("POST", "/pos/shifts/open", master, { id: "shift-ret", registerCode: "RT", cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 0 });
    const retSale = await call("POST", "/pos/sales", master, sale({ register: "RT", shiftId: "shift-ret", no: "9001", lines: [line("ret-a", 4, 3500), line("ret-b", 2, 5000)], discount: 2400, extra: { promoDiscount: 2400 } }));
    const qty = async (id: string) => (await call("GET", `/collections/inventory/${id}`, master)).body?.quantity;
    check("nota retur dibuat (total 21.600, stok 96/98)", retSale.status === 201 && retSale.body.total === 21600 && (await qty("ret-a")) === 96 && (await qty("ret-b")) === 98, retSale.body?.total ?? retSale);
    const retNoAppr = await call("POST", "/pos/sales/sale-9001/returns", slave1, { id: "ret-x", lines: [{ lineIndex: 0, quantity: 1 }] });
    check("retur dari slave tanpa approval ditolak", retNoAppr.status === 403, retNoAppr.status);
    const r1 = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 1 }], reason: "rusak", refundShiftId: "shift-ret" });
    check(
      "retur sebagian: 1 dari 4, uang = 3.500 × 0,9 (diskon proporsional), stok 97, nota tetap completed",
      r1.status === 201 && r1.body.return.amount === 3150 && (await qty("ret-a")) === 97 && r1.body.sale.status === "completed" && r1.body.sale.returnedQuantities[0] === 1,
      r1.body,
    );
    const rOver = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-2", lines: [{ lineIndex: 0, quantity: 4 }] });
    check("retur melebihi sisa (4 > 3) ditolak", rOver.status === 422, rOver);
    const rBadLine = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-3", lines: [{ lineIndex: 7, quantity: 1 }] });
    check("baris yang tidak ada ditolak", rBadLine.status === 400, rBadLine.status);
    const rRetry = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-1", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-ret" });
    check("retry retur (outbox) idempoten: stok tidak naik dua kali", rRetry.status === 201 && (await qty("ret-a")) === 97, { s: rRetry.status, q: await qty("ret-a") });
    const legacy = await call("POST", "/pos/sales/sale-9001/status", master, { status: "refunded" });
    check("refund/void penuh setelah retur sebagian ditolak (cegah stok/kas ganda)", legacy.status === 409, legacy.status);
    const r2 = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-4", lines: [{ lineIndex: 0, quantity: 3 }, { lineIndex: 1, quantity: 2 }], refundShiftId: "shift-ret" });
    check(
      "retur sisa → nota refunded, uang = sisa total 18.450, stok kembali 100/100",
      r2.status === 201 && r2.body.sale.status === "refunded" && r2.body.return.amount === 18450 && r2.body.sale.returnedAmount === 21600 && (await qty("ret-a")) === 100 && (await qty("ret-b")) === 100,
      r2.body,
    );
    const rAfter = await call("POST", "/pos/sales/sale-9001/returns", master, { id: "ret-5", lines: [{ lineIndex: 1, quantity: 1 }] });
    check("nota yang sudah diretur penuh tidak bisa diretur lagi", rAfter.status === 409, rAfter.status);
    const retList = await call("GET", "/pos/returns?saleId=sale-9001", master);
    check("daftar retur per nota", Array.isArray(retList.body) && retList.body.length === 2, retList.body?.length);
    const retClose = await call("POST", "/pos/shifts/shift-ret/close", master, { countedCash: 0, closedByUsername: "kasir1" });
    const excRet = await call("GET", "/pos/exceptions", master);
    check("E16: tutup shift tanpa selisih tidak membuat exception", !(excRet.body as any[]).some((e) => e.type === "cash-variance" && e.shiftId === "shift-ret"), excRet.body?.length);
    check("expectedCash shift = 21.600 − 3.150 − 18.450 = 0", retClose.status === 201 && retClose.body.expectedCash === 0, retClose.body);

    // Retur keesokan hari: nota dari shift yang sudah ditutup, uang keluar dari laci shift aktif.
    await call("POST", "/pos/shifts/open", master, { id: "shift-ret2", registerCode: "RT", cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 50000 });
    await call("POST", "/pos/sales", master, sale({ register: "RT", shiftId: "shift-ret2", no: "9002", lines: [line("ret-a", 2, 3500)] }));
    const c2 = await call("POST", "/pos/shifts/shift-ret2/close", master, { countedCash: 57000, closedByUsername: "kasir1" });
    await call("POST", "/pos/shifts/open", master, { id: "shift-ret3", registerCode: "RT", cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 50000 });
    const rx = await call("POST", "/pos/sales/sale-9002/returns", master, { id: "ret-6", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-ret3" });
    const c3 = await call("POST", "/pos/shifts/shift-ret3/close", master, { countedCash: 46500, closedByUsername: "kasir1" });
    check(
      "retur nota shift lama dibayar dari laci shift aktif (50.000 − 3.500), shift lama tidak berubah",
      c2.body?.expectedCash === 57000 && rx.status === 201 && rx.body.return.shiftId === "shift-ret3" && c3.body?.expectedCash === 46500 && c3.body?.variance === 0,
      { c2: c2.body?.expectedCash, rx: rx.body?.return?.amount, c3: c3.body?.expectedCash },
    );

    console.log("Kas keluar: batas wajar & PIN di atas ambang, ditegakkan server (E08)");
    await call("POST", "/pos/shifts/open", master, { id: "shift-e08", registerCode: "RT", cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 100000 });
    // Mode ketat kas (opsional): ambang PIN Rp 500.000, batas Rp 10 jt, blokir melebihi isi laci.
    const settings0 = await call("PUT", "/pos/settings", master, { cashOutApprovalThreshold: 500000, cashMovementMax: 10000000, blockCashOutOverDrawer: true }, BASE, masterOwnerSess);
    check("mode ketat kas: ambang PIN 500.000, batas 10 jt, blokir > isi laci", settings0.body?.cashOutApprovalThreshold === 500000 && settings0.body?.cashMovementMax === 10000000 && settings0.body?.blockCashOutOverDrawer === true, settings0.body);
    const huge = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-huge", kind: "cash-out", amount: 50_000_000, reason: "uji", actorUsername: "kasir1" });
    check("kas keluar Rp 50 jt ditolak (melebihi batas wajar) walau dari PC master", huge.status === 422, huge);
    const hugeIn = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-hugein", kind: "cash-in", amount: 50_000_000, reason: "uji", actorUsername: "kasir1" });
    check("kas masuk Rp 50 jt juga ditolak (batas wajar)", hugeIn.status === 422, hugeIn.status);
    const overDrawer = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-over", kind: "cash-out", amount: 150000, reason: "uji", actorUsername: "kasir1" });
    check("kas keluar melebihi isi laci (150rb > 100rb) ditolak", overDrawer.status === 422, overDrawer);
    await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-in", kind: "cash-in", amount: 2_000_000, reason: "Tambah modal", actorUsername: "kasir1" });
    const noPin = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-big", kind: "cash-out", amount: 600000, reason: "Setor bank", actorUsername: "kasir1" });
    check("kas keluar 600rb tanpa PIN ditolak 403 (tanpa bypass PC master)", noPin.status === 403, noPin);
    const cashierAppr = await call("POST", "/pos/approvals/verify", master, { action: "cashOut", targetId: "mv-e08-big", approverUsername: "kasir1", pin: "1111", requestedByUsername: "kasir1" });
    check("kasir tidak bisa mengotorisasi kas keluar", cashierAppr.status === 401 || cashierAppr.status === 403, cashierAppr.status);
    const spvAppr = await call("POST", "/pos/approvals/verify", master, { action: "cashOut", targetId: "mv-e08-big", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir1" });
    const wrongMv = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-other", kind: "cash-out", amount: 600000, reason: "Setor bank", approvalId: spvAppr.body?.approvalId });
    check("approval kas keluar terikat ke movement-nya", wrongMv.status === 400, wrongMv.status);
    const withPin = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-big", kind: "cash-out", amount: 600000, reason: "Setor bank", actorUsername: "kasir1", approvalId: spvAppr.body?.approvalId });
    check("kas keluar 600rb dengan PIN supervisor diterima + tercatat penyetuju", withPin.status === 201 && withPin.body.approverUsername === "spv", withPin.body);
    const reuseCash = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-big2", kind: "cash-out", amount: 600000, reason: "x", approvalId: spvAppr.body?.approvalId });
    check("approval kas keluar sekali pakai", reuseCash.status === 409 || reuseCash.status === 400, reuseCash.status);
    const selfSpv = await call("POST", "/pos/approvals/verify", master, { action: "cashOut", targetId: "mv-e08-self", approverUsername: "spv", pin: "9999", requestedByUsername: "spv" });
    const selfMv = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-self", kind: "cash-out", amount: 550000, reason: "Bayar supplier", actorUsername: "spv", approvalId: selfSpv.body?.approvalId });
    check("supervisor boleh mengotorisasi kas keluarnya sendiri dengan PIN", selfSpv.status === 201 && selfMv.status === 201, { a: selfSpv.status, m: selfMv.status });
    const small = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-small", kind: "cash-out", amount: 400000, reason: "Beli galon", actorUsername: "kasir1" });
    check("kas keluar ≤ ambang tanpa PIN tetap bisa", small.status === 201, small);
    const slaveSet = await call("PUT", "/pos/settings", slave1, { cashOutApprovalThreshold: 0 });
    check("ambang hanya bisa diubah dari PC master", slaveSet.status === 403, slaveSet.status);
    const setLow = await call("PUT", "/pos/settings", master, { cashOutApprovalThreshold: 100000 }, BASE, masterOwnerSess);
    const lowNoPin = await call("POST", "/pos/shifts/shift-e08/cash-movements", master, { id: "mv-e08-low", kind: "cash-out", amount: 150000, reason: "x", actorUsername: "kasir1" });
    check("ambang bisa dikonfigurasi (100rb → kas keluar 150rb wajib PIN)", setLow.body?.cashOutApprovalThreshold === 100000 && lowNoPin.status === 403, { set: setLow.body, s: lowNoPin.status });
    await call("PUT", "/pos/settings", master, { cashOutApprovalThreshold: 500000 }, BASE, masterOwnerSess);

    console.log("Ekspektasi kas memperhitungkan retur/refund tunai (E12)");
    await call("POST", "/pos/sales", master, sale({ register: "RT", shiftId: "shift-e08", no: "9101", lines: [line("ret-a", 2, 3500)], extra: { id: "sale-9101" } }));
    await call("POST", "/pos/sales", master, sale({ register: "RT", shiftId: "shift-e08", no: "9102", lines: [line("ret-a", 4, 3500)], extra: { id: "sale-9102", paymentMethod: "card" } }));
    await call("POST", "/pos/sales", master, sale({ register: "RT", shiftId: "shift-e08", no: "9103", lines: [line("ret-a", 2, 3500)], extra: { id: "sale-9103", paymentMethod: "qris" } }));
    const retCash = await call("POST", "/pos/sales/sale-9101/returns", master, { id: "ret-e12-1", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-e08" });
    const retCardCash = await call("POST", "/pos/sales/sale-9102/returns", master, { id: "ret-e12-2", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-e08", refundMethod: "cash" });
    const retCardOrig = await call("POST", "/pos/sales/sale-9102/returns", master, { id: "ret-e12-3", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-e08" });
    check("retur nota kartu: metode refund tercatat (cash vs original)", retCash.body?.return?.refundMethod === "cash" && retCardCash.body?.return?.refundMethod === "cash" && retCardOrig.body?.return?.refundMethod === "original", [retCash.body?.return?.refundMethod, retCardCash.body?.return?.refundMethod, retCardOrig.body?.return?.refundMethod]);
    // Refund penuh nota QRIS yang dibayar TUNAI dari laci tidak mengubah laci (metode asal) — default.
    await call("POST", "/pos/sales/sale-9103/status", master, { status: "refunded", refundShiftId: "shift-e08" });
    const e12Close = await call("POST", "/pos/shifts/shift-e08/close", master, { countedCash: 0, closedByUsername: "kasir1" });
    // 100.000 + 7.000 (tunai 9101) + 2.000.000 − 600.000 − 550.000 − 400.000 − 3.500 (retur tunai) − 3.500 (retur kartu dibayar tunai)
    const e12Expected = 100000 + 7000 + 2000000 - 600000 - 550000 - 400000 - 3500 - 3500;
    check(
      "expectedCash = modal + tunai + kas masuk − kas keluar − retur/refund tunai",
      e12Close.status === 201 && e12Close.body.expectedCash === e12Expected,
      { got: e12Close.body?.expectedCash, want: e12Expected, body: e12Close.body },
    );

    console.log("Harga berubah di master saat cache slave basi (Retest 5)");
    await call("POST", "/pos/shifts/open", slave1, { id: "shift-teh", registerCode: reg1, cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 0 });
    await call("POST", "/collections/inventory", master, { id: "teh", name: "Teh", sku: "TEH", unit: "pcs", quantity: 100, sellPrice: 5000, conversions: [{ unit: "dus", factorToBase: 24, sellPrice: 110000 }], status: "in_stock" });
    const reprice = await call("PUT", "/collections/inventory/teh", master, { sellPrice: 5500, conversions: [{ unit: "dus", factorToBase: 24, sellPrice: 120000 }] });
    check("perubahan harga menyimpan priceHistory (harga lama)", reprice.status === 200 && reprice.body.priceHistory?.[0]?.sellPrice === 5000, reprice.body.priceHistory);
    const stalePrice = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-teh", no: "0090", lines: [line("teh", 1, 5000), line("teh", 1, 110000, "dus")] }));
    check("nota dengan harga lama (cache slave basi) diterima + ditandai review, bukan 422", stalePrice.status === 201 && stalePrice.body.reviewRequired === true, stalePrice.body?.message ?? stalePrice.body?.reviewReasons);
    const staleCheap = await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-teh", no: "0091", lines: [line("teh", 1, 4000)] }));
    check(
      "harga di bawah harga lama tetap masuk + review, bukan 422",
      staleCheap.status === 201 && staleCheap.body?.reviewRequired === true,
      staleCheap.body ?? staleCheap,
    );
    const forged = await call("PUT", "/collections/inventory/teh", master, { priceHistory: [{ sellPrice: 1, conversions: [], until: new Date().toISOString() }] });
    const afterForge = await call("GET", "/collections/inventory/teh", master);
    check("priceHistory tidak bisa ditulis klien", forged.status === 200 && afterForge.body.priceHistory?.[0]?.sellPrice === 5000, afterForge.body.priceHistory);

    console.log("Kebijakan & Keamanan Toko: longgar vs ketat (r8)");
    const loose = await call("PUT", "/pos/settings", master, {
      cashOutApprovalThreshold: null, cashMovementMax: null, cashVarianceTolerance: null,
      blockCashOutOverDrawer: false, voidStrictOrigin: false, requireApprovalVoidRefund: false,
    }, BASE, masterOwnerSess);
    check("kebijakan bisa dikosongkan lagi (unset = longgar)", loose.status === 200 && loose.body.cashVarianceTolerance === null && loose.body.cashOutApprovalThreshold === null && loose.body.cashMovementMax === null && loose.body.voidStrictOrigin === false, loose.body);
    const badPolicy = await call("PUT", "/pos/settings", master, { cashVarianceTolerance: -1 }, BASE, masterOwnerSess);
    check("nilai kebijakan negatif ditolak (validasi dasar)", badPolicy.status === 400, badPolicy.status);
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-teh", no: "0401", lines: [line("teh", 1, 5500)] }));
    const looseRefund = await call("POST", "/pos/sales/sale-0401/status", slave1, { status: "refunded" });
    check("longgar: refund di register asal tanpa approval diterima (tercatat)", looseRefund.status === 201 && looseRefund.body.status === "refunded", looseRefund);
    const looseOut = await call("POST", "/pos/shifts/shift-teh/cash-movements", slave1, { id: "mv-loose-1", kind: "cash-out", amount: 600000, reason: "Bayar supplier", actorUsername: "kasir1" });
    check("longgar: kas keluar besar tanpa PIN & melebihi isi laci diterima, ditandai overDrawer", looseOut.status === 201 && looseOut.body.overDrawer === true, looseOut.body);
    const absurd = await call("POST", "/pos/shifts/shift-teh/cash-movements", slave1, { id: "mv-loose-2", kind: "cash-in", amount: 2_000_000_000, reason: "salah ketik", actorUsername: "kasir1" });
    check("nominal mustahil (> Rp 1 miliar) selalu ditolak", absurd.status === 400, absurd.status);
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-teh", no: "0402", lines: [line("teh", 1, 5500)] }));
    const crossOpen = await call("POST", "/pos/sales/sale-0402/status", slave2, { status: "voided", refundShiftId: "shift-2" });
    check("longgar: void dari register lain ditolak selama shift asal berjalan", crossOpen.status === 403, crossOpen.status);
    const crossRet = await call("POST", "/pos/sales/sale-0402/returns", slave2, { id: "ret-r8-1", lines: [{ lineIndex: 0, quantity: 1 }], refundShiftId: "shift-2" });
    check("longgar: retur dari register lain ditolak selama shift asal berjalan", crossRet.status === 403, crossRet.status);
    const looseClose = await call("POST", "/pos/shifts/shift-teh/close", slave1, { countedCash: 0, variance: -50000, closedByUsername: "kasir1" });
    const looseExc = await call("GET", "/pos/exceptions", master);
    check(
      "longgar: tutup shift dengan selisih besar tanpa PIN diterima, selisih tercatat, tanpa exception",
      looseClose.status === 201 && typeof looseClose.body.variance === "number" &&
        !(looseExc.body as any[]).some((e) => e.type === "cash-variance" && e.shiftId === "shift-teh"),
      looseClose.body?.variance,
    );
    const crossClosed = await call("POST", "/pos/sales/sale-0402/status", slave2, { status: "voided", refundShiftId: "shift-2" });
    check("longgar: setelah shift asal ditutup, void dari register mana pun diterima", crossClosed.status === 201 && crossClosed.body.status === "voided" && crossClosed.body.refundedInShiftId === "shift-2", crossClosed);

    const strict = await call("PUT", "/pos/settings", master, { voidStrictOrigin: true, requireApprovalVoidRefund: true, cashVarianceTolerance: 5000, blockCashOutOverDrawer: true }, BASE, masterOwnerSess);
    check("ketat diaktifkan", strict.body?.voidStrictOrigin === true && strict.body?.blockCashOutOverDrawer === true, strict.body);
    await call("POST", "/pos/shifts/open", slave1, { id: "shift-strict", registerCode: reg1, cashierUsername: "kasir1", cashierName: "Kasir 1", openingCash: 10000 });
    await call("POST", "/pos/sales", slave1, sale({ register: reg1, shiftId: "shift-strict", no: "0403", lines: [line("teh", 1, 5500)] }));
    const strictRefund = await call("POST", "/pos/sales/sale-0403/status", slave1, { status: "refunded" });
    check("ketat: refund tanpa approval ditolak 403", strictRefund.status === 403, strictRefund.status);
    const strictOut = await call("POST", "/pos/shifts/shift-strict/cash-movements", slave1, { id: "mv-strict-1", kind: "cash-out", amount: 50000, reason: "x", actorUsername: "kasir1" });
    check("ketat: kas keluar melebihi isi laci ditolak 422", strictOut.status === 422, strictOut.status);
    const strictCloseNo = await call("POST", "/pos/shifts/shift-strict/close", slave1, { countedCash: 0, variance: -15500, closedByUsername: "kasir1" });
    check("ketat: selisih di atas toleransi tanpa PIN ditolak 403", strictCloseNo.status === 403, strictCloseNo);
    const vAppr = await call("POST", "/pos/approvals/verify", slave1, { action: "closeShiftVariance", targetId: "shift-strict", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir1" });
    const strictClose = await call("POST", "/pos/shifts/shift-strict/close", slave1, { countedCash: 0, variance: -15500, closedByUsername: "kasir1", varianceApprovalId: vAppr.body?.approvalId });
    const strictExc = await call("GET", "/pos/exceptions", master);
    check(
      "ketat: dengan PIN supervisor diterima + exception cash-variance (Inbox)",
      strictClose.status === 201 && (strictExc.body as any[]).some((e) => e.type === "cash-variance" && e.shiftId === "shift-strict" && e.approved === true),
      strictClose.status,
    );
    const apprS = await call("POST", "/pos/approvals/verify", slave2, { action: "refundSale", targetId: "sale-0403", approverUsername: "spv", pin: "9999", requestedByUsername: "kasir2" });
    const strictVoidClosed = await call("POST", "/pos/sales/sale-0403/status", slave2, { status: "voided", approvalId: apprS.body?.approvalId, refundShiftId: "shift-2" });
    check("ketat: void setelah shift asal tutup ditolak (pakai Refund/Retur)", strictVoidClosed.status === 409, strictVoidClosed.status);
    const strictRefundClosed = await call("POST", "/pos/sales/sale-0403/status", slave2, { status: "refunded", approvalId: apprS.body?.approvalId, refundShiftId: "shift-2" });
    check("ketat: refund dengan PIN dari register lain setelah shift asal tutup diterima", strictRefundClosed.status === 201, strictRefundClosed);
    const audits = await call("GET", "/collections/audit_logs?limit=500", master);
    const auditRows = Array.isArray(audits.body) ? audits.body : audits.body?.items ?? audits.body?.rows ?? [];
    check("perubahan kebijakan tercatat di audit_logs master", auditRows.some((a: any) => a.entity === "Kebijakan & Keamanan Toko" && /voidStrictOrigin/.test(a.details ?? "")), auditRows.length);
    await call("PUT", "/pos/settings", master, { voidStrictOrigin: false, requireApprovalVoidRefund: false, cashVarianceTolerance: null, blockCashOutOverDrawer: false }, BASE, masterOwnerSess);
    // Instalasi lama: baris tanpa revisi berisi seed Rp 5.000 dari klien → dibaca unset (idempoten).
    const legacyRow = await call("PUT", "/collections/pos_server_settings/default", master, { policyRevision: 0, cashVarianceTolerance: 5000 }, BASE, masterOwnerSess);
    const legacyRead = await call("GET", "/pos/settings", master);
    const legacyRead2 = await call("GET", "/pos/settings", master);
    check("migrasi: seed toleransi lama Rp 5.000 tanpa revisi → unset, idempoten", legacyRow.status === 200 && legacyRead.body.cashVarianceTolerance === null && legacyRead2.body.cashVarianceTolerance === null, { s: legacyRow.status, v: legacyRead.body.cashVarianceTolerance });
    const chosen = await call("PUT", "/pos/settings", master, { cashVarianceTolerance: 5000 }, BASE, masterOwnerSess);
    check("toleransi Rp 5.000 yang dipilih owner tetap dihormati", chosen.body?.cashVarianceTolerance === 5000, chosen.body);
    await call("PUT", "/pos/settings", master, { cashVarianceTolerance: null }, BASE, masterOwnerSess);

    console.log("PIN terkunci bukan 401 token perangkat (#253 A5)");
    await call("POST", "/pos/users", master, { username: "spvlock", name: "Spv Kunci", role: "supervisor", pin: "4321" }, BASE, masterOwnerSess);
    const lockTry = (pin: string) =>
      call("POST", "/pos/approvals/verify", slave1, { action: "refundSale", targetId: "x-lock", approverUsername: "spvlock", pin, requestedByUsername: "kasir1" });
    for (let i = 0; i < 5; i += 1) await lockTry("0000");
    const lockedRes = await lockTry("4321");
    check(
      "PIN terkunci → 429 + code PIN_LOCKED (bukan 401)",
      lockedRes.status === 429 && lockedRes.body?.code === "PIN_LOCKED" && typeof lockedRes.body?.message === "string",
      lockedRes,
    );
    const slave1Still = await call("GET", "/devices/me", slave1);
    check("perangkat tetap terpasang setelah PIN terkunci", slave1Still.status === 200, slave1Still.status);
    const badToken = await call("GET", "/devices/me", "token-palsu");
    check("token perangkat tidak valid → 401 + code DEVICE_TOKEN_INVALID", badToken.status === 401 && badToken.body?.code === "DEVICE_TOKEN_INVALID", badToken);

    console.log("Pencabutan perangkat oleh master");
    const ownerForRevoke = await call("POST", "/auth/verify", master, { login: "owner", password: "rahasia123" });
    check(
      "sesi owner siap untuk pencabutan",
      ownerForRevoke.status === 201 && typeof ownerForRevoke.body?.sessionToken === "string",
      ownerForRevoke,
    );
    const rev = await call(
      "DELETE",
      `/devices/${s2.body.deviceId}`,
      master,
      undefined,
      BASE,
      ownerForRevoke.body?.sessionToken,
    );
    const s2After = await call("GET", "/devices/me", slave2);
    check(
      "master mencabut slave-2 → 401 DEVICE_TOKEN_INVALID",
      rev.status === 200 && s2After.status === 401 && s2After.body?.code === "DEVICE_TOKEN_INVALID",
      { rev, s2After },
    );
    const code4 = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
    const repair = await call("POST", "/devices/pair", null, { code: code4.body.code, name: "Kasir 2", registerCode: reg2 });
    check("pairing ulang mengambil kembali register perangkat yang dicabut", repair.status === 201 && repair.body.registerCode === reg2, repair.body);
    const code5 = await call("POST", "/devices/pairing-codes", master, undefined, BASE, masterOwnerSess);
    const hijack = await call("POST", "/devices/pair", null, { code: code5.body.code, name: "Penyusup", registerCode: reg1 });
    check("register perangkat aktif tidak bisa direbut saat pairing", hijack.status === 201 && hijack.body.registerCode !== reg1, hijack.body);

    console.log("Backup snapshot master (B32)");
    const backupPath = join(dir, "backups", "backup_test_20261027_120000.db");
    const postAdmin = (headers: Record<string, string>, body: unknown, base = BASE) =>
      fetch(`${base}/admin/backup`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const noKey = await postAdmin({}, { path: backupPath });
    check("backup tanpa kunci admin → 403", noKey.status === 403);
    const badPath = await postAdmin({ "x-kit-admin": adminKey(MASTER_CODE) }, { path: join(dir, "evil.db") });
    check("backup ke path tidak valid → 400", badPath.status === 400);
    if (LAN_BASE) {
      const remote = await postAdmin({ "x-kit-admin": adminKey(MASTER_CODE) }, { path: backupPath }, LAN_BASE);
      check("backup dari IP LAN (non-loopback) → 403", remote.status === 403);
    }
    const ok = await postAdmin({ "x-kit-admin": adminKey(MASTER_CODE) }, { path: backupPath });
    check("backup snapshot dari loopback → 200 + file ada", ok.status === 200 && existsSync(backupPath));
    if (existsSync(backupPath)) {
      const { DatabaseSync } = await import("node:sqlite");
      const snap = new DatabaseSync(backupPath, { readOnly: true });
      const n = (snap.prepare("SELECT COUNT(*) AS n FROM entities WHERE collection = 'pos_sales'").get() as { n: number }).n;
      snap.close();
      check("snapshot berisi data penjualan", n > 0, n);
    }
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${passed} lulus, ${failures.length} gagal`);
  if (failures.length) {
    console.log("Gagal:", failures);
    if (process.env.DEBUG_API_TEST) console.log(log);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
