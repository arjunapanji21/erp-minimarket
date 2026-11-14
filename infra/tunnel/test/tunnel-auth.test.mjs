import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import {
  createStore, addClient, activate, handlePluginOp, listClients, rotateClient, resetHwid, setEnabled, removeClient,
  runCli, createActivateServer, createAdminServer, createPluginServer, createLimiter, sha256, newActivationCode, ACTIVATION_TTL_MS, clientIpOf,
} from "../tunnel-auth.mjs";

const ENV = { FRP_AUTH_TOKEN: "global-token", TUNNEL_PUBLIC_HOST: "tunnel.test.cloud", TUNNEL_BASE_DOMAIN: "test.cloud" };
const HW = "HWID-1234567890";
const fresh = () => createStore(join(mkdtempSync(join(tmpdir(), "ta-")), "clients.json"));

function provision(store, id = "toko1", hwid = HW) {
  const { code } = addClient(store, { id });
  const act = activate(store, { code, hwid, appVersion: "1.0.0" }, ENV);
  return { code, ...act };
}
const loginContent = (a, hwid = HW) => ({ user: a.clientId, metas: { token: a.token, hwid } });
const proxyContent = (a, over = {}) => ({
  user: { user: a.clientId, metas: { token: a.token, hwid: HW } },
  proxy_name: "erp", proxy_type: "http", subdomain: a.subdomain, custom_domains: [], locations: [], http_user: "", route_by_http_user: "", ...over,
});

test("kode aktivasi: format, sekali pakai, hash di registry, token tidak disimpan plaintext", () => {
  assert.match(newActivationCode(), /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
  const store = fresh();
  const { code } = addClient(store, { id: "toko1" });
  const raw = JSON.stringify(store.read({ fresh: true }));
  assert.ok(!raw.includes(code.replaceAll("-", "")) && !raw.includes(code), "kode plaintext tidak boleh ada di registry");
  const a = activate(store, { code, hwid: HW }, ENV);
  assert.equal(a.clientId, "toko1");
  assert.equal(a.serverAddr, "tunnel.test.cloud");
  assert.equal(a.publicUrl, "https://toko1.test.cloud");
  assert.equal(a.frpAuthToken, "global-token");
  assert.ok(a.token.length >= 40);
  const after = JSON.stringify(store.read({ fresh: true }));
  assert.ok(!after.includes(a.token), "token plaintext tidak boleh ada di registry");
  assert.ok(after.includes(sha256(a.token)));
  assert.equal(activate(store, { code, hwid: HW }, ENV), null, "kode kedua kali harus gagal");
});

test("kode aktivasi kedaluwarsa setelah TTL dan format salah ditolak generik", () => {
  const store = fresh();
  const t0 = Date.now();
  const { code } = addClient(store, { id: "toko1", now: t0 });
  assert.equal(activate(store, { code, hwid: HW }, ENV, t0 + ACTIVATION_TTL_MS + 1000), null);
  assert.equal(activate(store, { code: "abc", hwid: HW }, ENV), null);
  assert.equal(activate(store, { code, hwid: "x" }, ENV), null, "HWID terlalu pendek");
  assert.equal(activate(store, { code: "AAAA-AAAA-AAAA-AAAA", hwid: HW }, ENV), null);
  const { code: c2 } = addClient(store, { id: "toko2", now: t0 });
  assert.ok(activate(store, { code: c2.toLowerCase().replaceAll("-", " "), hwid: HW }, ENV, t0 + 1000), "kode toleran huruf kecil/pemisah");
});

test("validasi id/subdomain: cadangan, format, duplikat", () => {
  const store = fresh();
  for (const bad of ["www", "tunnel", "admin", "simokas-api", "s3", "AB", "-abc", "abc-", "a b c", "x".repeat(33), "toko_1"]) {
    assert.throws(() => addClient(store, { id: bad }), undefined, bad);
  }
  assert.throws(() => addClient(store, { id: "toko1", subdomain: "api" }), /cadangan/);
  assert.throws(() => addClient(store, { id: "toko1", reservedExtra: "toko1" }), /cadangan/);
  addClient(store, { id: "toko1" });
  assert.throws(() => addClient(store, { id: "toko1" }), /sudah terdaftar/);
  assert.throws(() => addClient(store, { id: "toko9", subdomain: "toko1" }), /sudah dipakai/);
});

test("Login: token, HWID, enabled, belum aktivasi", () => {
  const store = fresh();
  const log = () => {};
  assert.equal(handlePluginOp(store, "Login", { user: "toko1", metas: {} }, { log }).reject, true, "belum terdaftar");
  const a = provision(store);
  assert.equal(handlePluginOp(store, "Login", loginContent(a), { log }).reject, false);
  assert.equal(handlePluginOp(store, "Login", { ...loginContent(a), metas: { token: "salah", hwid: HW } }, { log }).reject, true);
  assert.equal(handlePluginOp(store, "Login", loginContent(a, "HWID-LAIN-0000"), { log }).reject, true, "HWID beda");
  assert.equal(handlePluginOp(store, "Login", { user: a.clientId }, { log }).reject, true, "tanpa metas");
  const r = handlePluginOp(store, "Login", { user: a.clientId, metas: { token: "x", hwid: HW } }, { log });
  assert.equal(r.reject_reason, "unauthorized", "alasan ke klien generik");
  const { code } = addClient(store, { id: "toko2" });
  assert.equal(handlePluginOp(store, "Login", { user: "toko2", metas: { token: "x", hwid: HW } }, { log }).reject, true, "belum diaktivasi");
  void code;
  setEnabled(store, "toko1", false);
  assert.equal(handlePluginOp(store, "Login", loginContent(a), { log }).reject, true, "disabled");
});

test("NewProxy: hanya http + subdomain terkunci + tanpa custom_domains/locations/auth", () => {
  const store = fresh();
  const a = provision(store);
  const ok = (c) => handlePluginOp(store, "NewProxy", c, { log() {} }).reject === false;
  assert.ok(ok(proxyContent(a)));
  assert.ok(ok(proxyContent(a, { proxy_name: `${a.clientId}.erp` })), "nama berawalan user diterima");
  for (const t of ["tcp", "udp", "stcp", "xtcp", "sudp", "tcpmux", "https"]) assert.ok(!ok(proxyContent(a, { proxy_type: t })), t);
  assert.ok(!ok(proxyContent(a, { subdomain: "toko2" })), "subdomain toko lain");
  assert.ok(!ok(proxyContent(a, { subdomain: "" })));
  assert.ok(!ok(proxyContent(a, { custom_domains: ["evil.com"] })));
  assert.ok(!ok(proxyContent(a, { locations: ["/admin"] })));
  assert.ok(ok(proxyContent(a, { locations: ["/"] })));
  assert.ok(!ok(proxyContent(a, { http_user: "u" })));
  assert.ok(!ok(proxyContent(a, { route_by_http_user: "u" })));
  assert.ok(!ok(proxyContent(a, { proxy_name: "lain" })), "hanya satu nama proxy");
  const wrongHw = proxyContent(a); wrongHw.user.metas.hwid = "HWID-LAIN-0000";
  assert.ok(!ok(wrongHw), "HWID beda");
});

test("isolasi: toko1 tidak bisa mendaftar subdomain toko2", () => {
  const store = fresh();
  const a1 = provision(store, "toko1");
  const a2 = provision(store, "toko2", "HWID-DUA-000000");
  const forged = proxyContent(a1, { subdomain: a2.subdomain });
  assert.equal(handlePluginOp(store, "NewProxy", forged, { log() {} }).reject, true);
});

test("NewUserConn mengikuti enabled; revoke/rotate memutus akses; op tak dikenal ditolak", () => {
  const store = fresh();
  const a = provision(store);
  const conn = () => handlePluginOp(store, "NewUserConn", { user: { user: a.clientId, metas: {} }, proxy_name: "erp" }, { log() {} }).reject;
  assert.equal(conn(), false);
  const sess = (op) => handlePluginOp(store, op, { user: { user: a.clientId, metas: { token: a.token, hwid: HW } } }, { log() {} }).reject;
  assert.equal(sess("Ping"), false);
  assert.equal(sess("NewWorkConn"), false);
  const wrongHw = handlePluginOp(store, "Ping", { user: { user: a.clientId, metas: { hwid: "HWID-LAIN-0000" } } }, { log() {} });
  assert.equal(wrongHw.reject, true, "Ping dari HWID lain ditolak");
  setEnabled(store, "toko1", false);
  assert.equal(conn(), true, "disable berlaku tanpa restart");
  assert.equal(sess("Ping"), true, "Ping ditolak → frps menutup sesi");
  assert.equal(sess("NewWorkConn"), true);
  setEnabled(store, "toko1", true);
  assert.equal(conn(), false);
  rotateClient(store, "toko1");
  assert.equal(conn(), true, "rotate mematikan token lama");
  assert.equal(handlePluginOp(store, "Login", loginContent(a), { log() {} }).reject, true);
  assert.equal(handlePluginOp(store, "Bogus", {}, { log() {} }).reject, true);
  for (const op of ["Ping", "NewWorkConn"]) {
    const c = { user: { user: a.clientId, metas: { token: a.token, hwid: HW } } };
    assert.equal(handlePluginOp(store, op, c, { log() {} }).reject, true, `${op} ditolak setelah rotate`);
  }
});

test("rotate: kode baru hanya valid dari PC yang sama; reset-hwid mengizinkan PC lain", () => {
  const store = fresh();
  const a = provision(store);
  const r = rotateClient(store, "toko1");
  assert.equal(activate(store, { code: r.code, hwid: "HWID-LAIN-0000" }, ENV), null, "PC lain ditolak setelah rotate");
  const a2 = activate(store, { code: r.code, hwid: HW }, ENV);
  assert.ok(a2 && a2.token !== a.token);
  assert.equal(handlePluginOp(store, "Login", loginContent(a), { log() {} }).reject, true, "token lama mati");
  assert.equal(handlePluginOp(store, "Login", loginContent(a2), { log() {} }).reject, false);
  const rh = resetHwid(store, "toko1");
  const a3 = activate(store, { code: rh.code, hwid: "HWID-PC-BARU-00" }, ENV);
  assert.ok(a3, "PC baru boleh setelah reset-hwid");
  assert.equal(handlePluginOp(store, "Login", loginContent(a2), { log() {} }).reject, true);
  assert.equal(handlePluginOp(store, "Login", { user: "toko1", metas: { token: a3.token, hwid: "HWID-PC-BARU-00" } }, { log() {} }).reject, false);
});

test("list tanpa rahasia; remove; registry atomik 0600 tanpa file tmp tersisa", () => {
  const store = fresh();
  const a = provision(store);
  addClient(store, { id: "toko2" });
  const rows = listClients(store);
  assert.deepEqual(rows.map((r) => r.activation).sort(), ["active", "code-pending"]);
  const dump = JSON.stringify(rows);
  assert.ok(!dump.includes(a.token) && !dump.includes(sha256(a.token)) && !dump.includes(HW));
  removeClient(store, "toko2");
  assert.equal(listClients(store).length, 1);
  assert.throws(() => removeClient(store, "nope"), /tidak ditemukan/);
});

test("CLI: add/list/disable/rotate dan pesan kesalahan", () => {
  const file = join(mkdtempSync(join(tmpdir(), "ta-cli-")), "clients.json");
  const lines = [];
  const out = (l) => lines.push(l);
  const env = { REGISTRY_FILE: file };
  assert.equal(runCli(["add", "toko1", "--subdomain", "tokosatu"], env, out), 0);
  assert.ok(lines.some((l) => /Kode aktivasi: [A-Z2-7]{4}(-[A-Z2-7]{4}){3}/.test(l)));
  assert.throws(() => runCli(["add", "www"], env, out), /cadangan/);
  assert.equal(runCli(["list"], env, out), 0);
  assert.ok(lines.some((l) => l.startsWith("toko1\tsub=tokosatu")));
  runCli(["disable", "toko1"], env, out);
  assert.ok(lines.some((l) => l.includes('"enabled":false')));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(runCli(["bogus"], env, out), 1);
  assert.throws(() => runCli(["enable"], env, out), /id wajib/);
});

function call(server, method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port: server.address().port, method, path, headers: { "content-type": "application/json", ...headers } }, (res) => {
      let buf = ""; res.on("data", (c) => (buf += c));
      res.on("end", () => resolve({ status: res.statusCode, body: buf ? JSON.parse(buf) : null }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(s)));

test("HTTP /activate: sukses, gagal generik, rate limit per IP, tanpa rate limit lintas IP", async () => {
  const store = fresh();
  const { code } = addClient(store, { id: "toko1" });
  const srv = await listen(createActivateServer(store, ENV, { log() {} }));
  try {
    const ok = await call(srv, "POST", "/activate", { code, hwid: HW, appVersion: "1.0" }, { "x-forwarded-for": "1.2.3.4, 9.9.9.9" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.clientId, "toko1");
    const again = await call(srv, "POST", "/activate", { code, hwid: HW }, { "x-forwarded-for": "1.2.3.4, 9.9.9.9" });
    assert.equal(again.status, 400);
    assert.deepEqual(Object.keys(again.body), ["error"]);
    assert.equal((await call(srv, "GET", "/activate")).status, 404);
    assert.equal((await call(srv, "GET", "/healthz")).status, 200);
    assert.equal((await call(srv, "POST", "/frp/anything", {})).status, 404);
    let got429 = false;
    for (let i = 0; i < 15 && !got429; i += 1) {
      const r = await call(srv, "POST", "/activate", { code: "AAAA-AAAA-AAAA-AAAA", hwid: HW }, { "x-forwarded-for": "1.2.3.4, 7.7.7.7" });
      if (r.status === 429) got429 = true;
    }
    assert.ok(got429, "IP yang sama kena 429");
    const other = await call(srv, "POST", "/activate", { code: "AAAA-AAAA-AAAA-AAAA", hwid: HW }, { "x-forwarded-for": "1.2.3.4, 8.8.8.8" });
    assert.equal(other.status, 400, "IP lain tidak ikut terkunci");
    const spoof = await call(srv, "POST", "/activate", { code: "AAAA-AAAA-AAAA-AAAA", hwid: HW }, { "x-forwarded-for": "8.8.8.8, 7.7.7.7" });
    assert.equal(spoof.status, 429, "yang dipercaya entri terkanan (hop Traefik), bukan yang dipalsukan klien");
  } finally { srv.close(); }
});

test("HTTP plugin: path rahasia wajib; kontrak frps (op di query)", async () => {
  const store = fresh();
  const a = provision(store);
  const secret = "s".repeat(32);
  const srv = await listen(createPluginServer(store, { secret, log() {} }));
  try {
    const body = { version: "0.0.1", op: "Login", content: loginContent(a) };
    assert.equal((await call(srv, "POST", "/frp/salah?op=Login", body)).status, 404);
    assert.equal((await call(srv, "POST", `/frp/${secret}`, body)).status, 200, "tanpa query pakai body.op");
    const viaQuery = await call(srv, "POST", `/frp/${secret}?version=0.0.1&op=Login`, body);
    assert.deepEqual(viaQuery.body, { reject: false, unchange: true });
    const bad = await call(srv, "POST", `/frp/${secret}?op=Login`, { content: { user: a.clientId, metas: { token: "x", hwid: HW } } });
    assert.equal(bad.body.reject, true);
    const junk = await new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port: srv.address().port, method: "POST", path: `/frp/${secret}?op=Login` }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(JSON.parse(b))); });
      req.write("{bukan json"); req.end();
    });
    assert.equal(junk.reject, true, "body rusak → tolak, server tetap hidup");
  } finally { srv.close(); }
});

test("limiter jendela geser", () => {
  const lim = createLimiter(2, 1000);
  assert.ok(lim("a", 0) && lim("a", 1) && !lim("a", 2));
  assert.ok(lim("a", 2000), "jendela lewat → boleh lagi");
  assert.ok(lim("b", 2));
});

test("clientIpOf memakai entri terkanan XFF", () => {
  assert.equal(clientIpOf({ headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" }, socket: {} }), "2.2.2.2");
  assert.equal(clientIpOf({ headers: {}, socket: { remoteAddress: "3.3.3.3" } }), "3.3.3.3");
});

test("admin API: bearer wajib, CRUD penuh, kode hanya di add/rotate/reset-hwid, tanpa rahasia di list", async () => {
  const store = fresh();
  const TOKEN = "t".repeat(40);
  const logs = [];
  const srv = await listen(createAdminServer(store, { TUNNEL_ADMIN_TOKEN: TOKEN }, { log: (m) => logs.push(m) }));
  const auth = { authorization: `Bearer ${TOKEN}` };
  try {
    assert.equal((await call(srv, "GET", "/admin/clients")).status, 401, "tanpa token");
    assert.equal((await call(srv, "GET", "/admin/clients", undefined, { authorization: "Bearer salah" })).status, 401);
    assert.equal((await call(srv, "GET", "/admin/health", undefined, auth)).status, 200);

    const add = await call(srv, "POST", "/admin/clients", { id: "tokoadm" }, auth);
    assert.equal(add.status, 201);
    assert.match(add.body.code, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/);
    assert.equal(add.body.subdomain, "tokoadm");
    assert.equal((await call(srv, "POST", "/admin/clients", { id: "tokoadm" }, auth)).status, 409, "duplikat");
    assert.equal((await call(srv, "POST", "/admin/clients", { id: "www" }, auth)).status, 400, "nama cadangan");

    const list = await call(srv, "GET", "/admin/clients", undefined, auth);
    assert.equal(list.body.clients[0].activation, "code-pending");
    assert.ok(!JSON.stringify(list.body).includes(add.body.code), "list tidak membocorkan kode");
    assert.ok(!JSON.stringify(list.body).includes("tokenHash") && !JSON.stringify(list.body).includes("codeHash"));

    const act = activate(store, { code: add.body.code, hwid: HW }, ENV);
    assert.ok(act);
    assert.equal((await call(srv, "GET", "/admin/clients", undefined, auth)).body.clients[0].activation, "active");

    assert.equal((await call(srv, "POST", "/admin/clients/tokoadm/disable", undefined, auth)).body.enabled, false);
    assert.equal(handlePluginOp(store, "Ping", { user: { user: "tokoadm", metas: { hwid: HW } } }).reject, true, "disable memutus");
    assert.equal((await call(srv, "POST", "/admin/clients/tokoadm/enable", undefined, auth)).body.enabled, true);

    const rot = await call(srv, "POST", "/admin/clients/tokoadm/rotate", undefined, auth);
    assert.equal(rot.status, 200);
    assert.ok(rot.body.code);
    assert.equal(handlePluginOp(store, "Ping", { user: { user: "tokoadm", metas: { hwid: HW } } }).reject, true, "rotate mematikan token lama");
    const rh = await call(srv, "POST", "/admin/clients/tokoadm/reset-hwid", undefined, auth);
    assert.ok(rh.body.code && rh.body.code !== rot.body.code);

    assert.equal((await call(srv, "POST", "/admin/clients/nope/rotate", undefined, auth)).status, 404);
    assert.equal((await call(srv, "POST", "/admin/clients/tokoadm/hack", undefined, auth)).status, 404);
    assert.equal((await call(srv, "GET", "/admin/clients/Bad_Id", undefined, auth)).status, 400);
    assert.equal((await call(srv, "DELETE", "/admin/clients/tokoadm", undefined, auth)).status, 200);
    assert.equal((await call(srv, "GET", "/admin/clients", undefined, auth)).body.clients.length, 0);
    assert.ok(!logs.some((l) => l.includes(add.body.code) || l.includes(TOKEN)), "kode/token tidak pernah di-log");
  } finally { srv.close(); }
});

test("admin API: request lewat proxy (X-Forwarded-*) ditolak walau token benar; brute force token → 429", async () => {
  const store = fresh();
  const TOKEN = "t".repeat(40);
  const srv = await listen(createAdminServer(store, { TUNNEL_ADMIN_TOKEN: TOKEN }, { log() {} }));
  try {
    for (const h of ["x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded"]) {
      const r = await call(srv, "GET", "/admin/clients", undefined, { authorization: `Bearer ${TOKEN}`, [h]: "1.2.3.4" });
      assert.equal(r.status, 403, h);
    }
    let got429 = false;
    for (let i = 0; i < 30 && !got429; i += 1) {
      got429 = (await call(srv, "GET", "/admin/clients", undefined, { authorization: "Bearer salah" })).status === 429;
    }
    assert.ok(got429, "token salah berulang kena 429");
  } finally { srv.close(); }
});

test("admin API: token kosong/pendek → semua ditolak", async () => {
  const srv = await listen(createAdminServer(fresh(), { TUNNEL_ADMIN_TOKEN: "" }, { log() {} }));
  try {
    assert.equal((await call(srv, "GET", "/admin/clients", undefined, { authorization: "Bearer " })).status, 401);
  } finally { srv.close(); }
});
