/**
 * Cloud replica sender (pilot): success, retry without early ack, lost answer (idempotent), batch
 * size limit, transaction groups never split, offline → catch-up, wrong token, 100 MB flag,
 * generation mismatch, flag off (no timer, no connection), unreachable cloud (backoff, short logs),
 * stalled status when batches keep being rejected, and no row contents in logs. Receiver = local HTTP server applying batches with the reference
 * consumer (ReplicaMirror), the same rules the cloud ingest follows.
 */
import { createRequire } from "node:module";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "replica-push-"));
process.env.DATABASE_KIND = "sqlite";
process.env.KIT_LOG_STDOUT = "false";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { ReplicaMirror, ReplicaCursorMismatch, ReplicaResnapshotRequired } = require("../dist/sync/replica-mirror.js");
const { ReplicaPusher, ReplicaPushService, loadReplicaPushConfig, REPLICA_LOG_LIMIT_BYTES, REPLICA_STALL_AFTER_REJECTIONS } = require("../dist/sync/replica-push.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (ok) passed += 1;
  else {
    failures.push(name);
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail).slice(0, 300));
  }
};

type Row = Record<string, unknown>;
const TOKEN = "lkrp_test_only_not_a_real_token";
let n = 0;
const ent = (id: string, extra: Row = {}): Row => {
  const at = new Date(Date.parse("2026-11-01T00:00:00Z") + (n += 1000)).toISOString();
  return { id, createdAt: at, updatedAt: at, version: 1, deletedAt: null, originDeviceId: "server", ...extra };
};

async function openStore(file: string, replica: boolean) {
  process.env.DATABASE_FILE = file;
  process.env.KIT_REPLICA_LOG = replica ? "true" : "false";
  return createDataStore();
}

// ------------------------------------------------------------------ fake receiver
type Fault = "503" | "500-after-commit" | "429" | "413" | "403" | "500-leak" | null;
class Receiver {
  server: Server | null = null;
  port = 0;
  mirror: any;
  posts: any[] = [];
  gets = 0;
  faults: Fault[] = [];
  token = TOKEN;
  /** After each committed batch: groups visible in the mirror (for "never half a group"). */
  onCommit: ((batch: any) => void) | null = null;

  static async start(file: string): Promise<Receiver> {
    const r = new Receiver();
    r.mirror = await ReplicaMirror.open(file);
    await r.listen();
    return r;
  }

  listen(port = 0): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    return new Promise((ok) => this.server!.listen(port, "127.0.0.1", () => {
      this.port = (this.server!.address() as { port: number }).port;
      ok();
    }));
  }

  stop(): Promise<void> {
    return new Promise((ok) => {
      this.server!.closeAllConnections?.();
      this.server!.close(() => ok());
    });
  }

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  private send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (req.headers.authorization !== `Bearer ${this.token}`) return this.send(res, 401, { error: "token_invalid" });
    if (req.method === "GET" && req.url === "/state") {
      this.gets += 1;
      const info = this.mirror.info();
      return this.send(res, 200, { ackSeq: this.mirror.cursor(), generation: info?.generation ?? null, epoch: info?.epoch ?? null });
    }
    if (req.method === "POST" && req.url === "/batches") {
      const batch = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      this.posts.push(batch);
      const fault = this.faults.shift() ?? null;
      if (fault === "503") return this.send(res, 503, { error: "unavailable" });
      if (fault === "429") return this.send(res, 429, { error: "rate_limited" }, { "retry-after": "120" });
      if (fault === "413") return this.send(res, 413, { error: "batch_too_large" });
      if (fault === "403") return this.send(res, 403, { error: "deployment_inactive" });
      if (fault === "500-leak") return this.send(res, 500, { error: `boom ${JSON.stringify(batch.rows).slice(0, 200)}` });
      try {
        const out = this.mirror.apply(batch);
        this.onCommit?.(batch);
        if (fault === "500-after-commit") return this.send(res, 500, { error: "lost_answer" });
        return this.send(res, 200, { ackSeq: out.cursor, applied: out.applied, staged: out.staged });
      } catch (e) {
        if (e instanceof ReplicaCursorMismatch) return this.send(res, 409, { error: "cursor_mismatch", ackSeq: (e as any).cursor });
        if (e instanceof ReplicaResnapshotRequired) return this.send(res, 409, { error: "epoch_changed" });
        return this.send(res, 500, { error: String(e) });
      }
    }
    return this.send(res, 404, { error: "not_found" });
  }
}

let clock = Date.parse("2026-12-01T03:00:00Z");
const now = () => clock;
const cfg = (url: string, extra: Row = {}) => ({
  baseUrl: url,
  token: TOKEN,
  intervalMs: 10 * 60_000,
  maxBatchBytes: 1_000_000,
  logLimitBytes: REPLICA_LOG_LIMIT_BYTES,
  ...extra,
});
const entityRows = async (db: any) =>
  (await db.query("SELECT collection, id, data, version FROM entities WHERE collection <> '_user_sessions' ORDER BY collection, id")) as Row[];
const mirrorRows = (r: Receiver) =>
  r.mirror["db"].prepare("SELECT collection, id, data, version FROM entities WHERE collection <> '_user_sessions' ORDER BY collection, id").all() as Row[];
const same = (a: Row[], b: Row[]) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------------ (0) config + flag off
{
  check("config: flag off → disabled", loadReplicaPushConfig({ KIT_REPLICA_PUSH_URL: "https://x", KIT_REPLICA_PUSH_TOKEN: "t" }).enabled === false);
  check("config: plain http (non-local) refused", loadReplicaPushConfig({ KIT_REPLICA_LOG: "true", KIT_REPLICA_PUSH_URL: "http://cloud.example", KIT_REPLICA_PUSH_TOKEN: "t" }).enabled === "invalid");
  const ok = loadReplicaPushConfig({ KIT_REPLICA_LOG: "true", KIT_REPLICA_PUSH_URL: "https://cloud.example/api/v1/store-replica/", KIT_REPLICA_PUSH_TOKEN: "t", KIT_REPLICA_PUSH_INTERVAL_MIN: "60" });
  check("config: https ok, interval clamped to 15 min", ok.enabled === true && ok.config.intervalMs === 15 * 60_000 && ok.config.baseUrl.endsWith("/store-replica"), ok);

  const off = await openStore(join(dir, "off.db"), false);
  let calls = 0;
  const p = new ReplicaPusher(off, cfg("http://127.0.0.1:9"), { now, fetch: async () => { calls += 1; throw new Error("x"); } });
  check("flag off: tick does nothing", (await p.tick()) === "disabled" && calls === 0);

  // Service level: flag off (or nothing to send to) → no pusher, no timer, no outgoing connection.
  const realFetch = globalThis.fetch;
  let outgoing = 0;
  globalThis.fetch = (async () => { outgoing += 1; throw new Error("no network in test"); }) as typeof fetch;
  const envBefore = { ...process.env };
  const serviceFor = (env: Record<string, string>) => {
    process.env.KIT_REPLICA_LOG = env.KIT_REPLICA_LOG ?? "";
    process.env.KIT_REPLICA_PUSH_URL = env.KIT_REPLICA_PUSH_URL ?? "";
    process.env.KIT_REPLICA_PUSH_TOKEN = env.KIT_REPLICA_PUSH_TOKEN ?? "";
    const svc = new ReplicaPushService(off);
    svc.onModuleInit();
    return svc;
  };
  const offSvc = serviceFor({ KIT_REPLICA_LOG: "false", KIT_REPLICA_PUSH_URL: "https://cloud.example/api/v1/store-replica", KIT_REPLICA_PUSH_TOKEN: TOKEN });
  check("flag off: service has no pusher, no timer", offSvc.pusher === null && offSvc["timer"] === null && offSvc.status() === null);
  const noTarget = serviceFor({ KIT_REPLICA_LOG: "true" });
  check("flag on, no URL/token: no pusher, no timer", noTarget.pusher === null && noTarget["timer"] === null);
  const onSvc = serviceFor({ KIT_REPLICA_LOG: "true", KIT_REPLICA_PUSH_URL: "https://cloud.example/api/v1/store-replica", KIT_REPLICA_PUSH_TOKEN: TOKEN });
  const timer = onSvc["timer"];
  check("flag on + config: one unref'd timer, nothing sent at start", timer !== null && timer.hasRef() === false && outgoing === 0);
  onSvc.onModuleDestroy();
  check("module destroy clears the timer", onSvc["timer"] === null);
  await new Promise((ok) => setTimeout(ok, 20));
  check("flag off: no outgoing connection at all", outgoing === 0, outgoing);
  globalThis.fetch = realFetch;
  for (const k of ["KIT_REPLICA_LOG", "KIT_REPLICA_PUSH_URL", "KIT_REPLICA_PUSH_TOKEN"]) {
    if (envBefore[k] === undefined) delete process.env[k];
    else process.env[k] = envBefore[k];
  }
  off.close();
}

// ------------------------------------------------------------------ (a) success + ack only after commit
const master = await openStore(join(dir, "master.db"), true);
for (let i = 0; i < 20; i += 1) await master.put("products", ent(`p${i}`, { name: `Barang ${i}` }));
const recv = await Receiver.start(join(dir, "mirror.db"));
const pusher = new ReplicaPusher(master, cfg(recv.url), { now, stateFile: join(dir, "push-state.json") });
{
  const before = await master.replicaStatus();
  check("a: log has rows before push", before.pendingRows > 0, before);
  const out = await pusher.tick();
  const after = await master.replicaStatus();
  check("a: tick synced", out === "synced", out);
  check("a: mirror equals master", same(await entityRows(master), mirrorRows(recv)));
  check("a: master acked to receiver cursor, log pruned", after.ackedSeq === recv.mirror.cursor() && after.pendingRows === 0, after);
  check("a: status records success", pusher.status().lastSuccessAt !== null && pusher.status().failures === 0);
  const again = await pusher.tick();
  check("a: idle tick sends an empty heartbeat batch", again === "synced" && recv.posts.at(-1).rows.length === 0);
  check("a: next delay = interval ± 2 min", Math.abs(pusher.nextDelayMs("synced") - 10 * 60_000) <= 2 * 60_000);
}

// ------------------------------------------------------------------ (b) 503 → retry later, no early ack
{
  await master.put("products", ent("p100", { name: "Gula" }));
  const ackBefore = (await master.replicaStatus()).ackedSeq;
  recv.faults.push("503");
  const out = await pusher.tick();
  check("b: 503 → failed", out === "failed", out);
  check("b: no ack on failure", (await master.replicaStatus()).ackedSeq === ackBefore);
  check("b: immediate retry waits (backoff)", (await pusher.tick()) === "backoff");
  check("b: backoff ≥ 30 s", pusher.nextDelayMs("failed") >= 30_000);
  clock += 2 * 60_000;
  check("b: after backoff → synced", (await pusher.tick()) === "synced");
  check("b: mirror has the row", mirrorRows(recv).some((r) => r.id === "p100"));

  // receiver commits but the answer is lost → master keeps the log; next send is a no-op duplicate
  await master.put("products", ent("p101", { name: "Teh" }));
  recv.faults.push("500-after-commit");
  check("b: lost answer → failed", (await pusher.tick()) === "failed");
  const st = await master.replicaStatus();
  check("b: lost answer → master did not prune", st.ackedSeq < recv.mirror.cursor(), { st, cursor: recv.mirror.cursor() });
  clock += 5 * 60_000;
  check("b: retry → synced (idempotent)", (await pusher.tick()) === "synced");
  check("b: retry → master acked, mirror == master", (await master.replicaStatus()).ackedSeq === recv.mirror.cursor() && same(await entityRows(master), mirrorRows(recv)));

  recv.faults.push("429");
  await master.put("products", ent("p102", { name: "Kopi" }));
  check("b: 429 → failed", (await pusher.tick()) === "failed");
  check("b: 429 honours Retry-After", pusher.nextDelayMs("failed") >= 110_000, pusher.nextDelayMs("failed"));
  clock += 3 * 60_000;
  check("b: after Retry-After → synced", (await pusher.tick()) === "synced");
}

// ------------------------------------------------------------------ (c) batch size + groups intact
{
  const small = new ReplicaPusher(master, cfg(recv.url, { maxBatchBytes: 4096 }), { now });
  // 12 transactions × 5 rows (~600 B each) → many batches of ≤ 4 KB, each ending on a group boundary.
  const groups = new Map<string, string[]>();
  for (let t = 0; t < 12; t += 1) {
    const ids: string[] = [];
    await master.transaction(async () => {
      for (let k = 0; k < 5; k += 1) {
        const id = `g${t}-${k}`;
        ids.push(id);
        await master.put("pos_sales", ent(id, { note: "x".repeat(400) }));
      }
    });
    groups.set(`g${t}`, ids);
  }
  let halfGroupSeen = false;
  recv.onCommit = () => {
    const have = new Set(mirrorRows(recv).filter((r) => r.collection === "pos_sales").map((r) => String(r.id)));
    for (const ids of groups.values()) {
      const k = ids.filter((id) => have.has(id)).length;
      if (k !== 0 && k !== ids.length) halfGroupSeen = true;
    }
  };
  const start = recv.posts.length;
  check("c: synced with small batches", (await small.tick()) === "synced");
  const sent = recv.posts.slice(start);
  const bytes = sent.map((b: any) => b.rows.reduce((s: number, r: unknown) => s + Buffer.byteLength(JSON.stringify(r)) + 1, 0));
  check("c: several batches", sent.length >= 5, sent.length);
  check("c: every batch ≤ limit", bytes.every((b: number) => b <= 4096), bytes);
  check("c: no batch ends inside a group", sent.every((b: any, i: number) => {
    const next = sent[i + 1];
    if (!next || !b.rows.length || !next.rows.length) return true;
    return b.rows.at(-1).txn !== next.rows[0].txn || b.partial;
  }));
  check("c: receiver never shows half a group", !halfGroupSeen);
  check("c: mirror == master", same(await entityRows(master), mirrorRows(recv)));

  // one transaction larger than the batch limit: split (partial) and staged until complete
  await master.transaction(async () => {
    for (let k = 0; k < 12; k += 1) await master.put("pos_sales", ent(`big-${k}`, { note: "y".repeat(800) }));
  });
  groups.set("big", Array.from({ length: 12 }, (_, k) => `big-${k}`));
  const s2 = recv.posts.length;
  check("c: oversized group delivered", (await small.tick()) === "synced");
  check("c: oversized group used partial batches", recv.posts.slice(s2).some((b: any) => b.partial));
  check("c: oversized group never half-visible", !halfGroupSeen);
  check("c: mirror == master after big group", same(await entityRows(master), mirrorRows(recv)));
  recv.onCommit = null;
}

// ------------------------------------------------------------------ (d) offline → catch-up
{
  const port = recv.port;
  await recv.stop();
  for (let i = 0; i < 30; i += 1) await master.put("products", ent(`off${i}`, { name: `Offline ${i}` }));
  const out = await pusher.tick();
  check("d: server down → offline", out === "offline", out);
  check("d: offline → log kept", (await master.replicaStatus()).pendingRows >= 30);
  clock += 60 * 60_000;
  check("d: still offline → offline again", (await pusher.tick()) === "offline");
  const failuresNow = pusher.status().failures;
  check("d: backoff grows", failuresNow >= 2 && pusher.nextDelayMs("offline") >= 60_000, pusher.status());
  await recv.listen(port);
  clock += 2 * 60 * 60_000;
  check("d: back online → synced", (await pusher.tick()) === "synced");
  check("d: caught up, mirror == master", same(await entityRows(master), mirrorRows(recv)));
  check("d: failures reset", pusher.status().failures === 0);
}

// ------------------------------------------------------------------ (e) wrong token
{
  await master.put("products", ent("tok1"));
  const ackBefore = (await master.replicaStatus()).ackedSeq;
  const bad = new ReplicaPusher(master, cfg(recv.url, { token: "lkrp_wrong" }), { now });
  const posts = recv.posts.length;
  check("e: wrong token → unauthorized", (await bad.tick()) === "unauthorized");
  check("e: nothing posted, nothing acked", recv.posts.length === posts && (await master.replicaStatus()).ackedSeq === ackBefore);
  const gets = recv.gets;
  check("e: stays stopped (no retry storm)", (await bad.tick()) === "unauthorized" && recv.gets === gets);
  check("e: right token still works", (await pusher.tick()) === "synced");
}

// ------------------------------------------------------------------ (f) 100 MB flag (scaled down)
{
  const big = new ReplicaPusher(master, cfg(recv.url, { logLimitBytes: 100 }), { now });
  for (let i = 0; i < 3; i += 1) await master.put("products", ent(`small-log-${i}`, { note: "z".repeat(200) }));
  check("f: small backlog skips the full log-size scan", (await big.tick()) === "synced" && big.status().resyncRequired === null, big.status());
  const tiny = new ReplicaPusher(master, cfg(recv.url, { logLimitBytes: 100, logSizeCheckMinRows: 0 }), { now });
  for (let i = 0; i < 5; i += 1) await master.put("products", ent(`big-log-${i}`, { note: "z".repeat(200) }));
  const out = await tiny.tick();
  check("f: over limit → flagged, deltas still delivered", out === "synced" && tiny.status().resyncRequired?.reason === "log_over_limit", tiny.status());
  check("f: no automatic full resend (no new generation)", (await master.replicaStatus()).generation === recv.mirror.info().generation);
  tiny.clearResync();
  check("f: operator clears flag", tiny.status().resyncRequired === null);
}

// ------------------------------------------------------------------ (h) cloud unreachable, stalled, no data in logs
{
  const MARK = "ROW-CONTENT-MARKER-7f3a";
  const lines: string[] = [];
  const origErr = console.error;
  const origLog = console.log;
  const origWarn = console.warn;
  const capture = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
  console.error = capture;
  console.log = capture;
  console.warn = capture;
  const stdoutBefore = process.env.KIT_LOG_STDOUT;
  process.env.KIT_LOG_STDOUT = "true";
  try {
    await master.put("products", ent("leak1", { name: MARK, pinHash: MARK }));

    // LAN master without internet: connection refused → offline, backoff, nothing thrown, no ack.
    const lan = new ReplicaPusher(master, cfg("http://127.0.0.1:9"), { now });
    const ackBefore = (await master.replicaStatus()).ackedSeq;
    let threw = false;
    let out = "";
    try { out = await lan.tick(); } catch { threw = true; }
    check("h: unreachable → offline, never throws", out === "offline" && !threw, out);
    check("h: unreachable → no ack, log kept", (await master.replicaStatus()).ackedSeq === ackBefore);
    check("h: unreachable → next try waits (no tight loop)", (await lan.tick()) === "backoff" && lan.nextDelayMs("offline") >= 30_000);
    const delays: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      clock += 2 * 60 * 60_000;
      await lan.tick();
      delays.push(lan.nextDelayMs("offline"));
    }
    check("h: backoff is capped at ~60 min", Math.max(...delays) <= 60 * 60_000 * 1.2 && delays.at(-1)! >= 45 * 60_000, delays);
    check("h: long offline streak → stalled (visible in status)", lan.status().stalled?.reason === "offline", lan.status());

    // Batch keeps being rejected → stalled after N rejections, backoff grows, success clears it.
    const rej = new ReplicaPusher(master, cfg(recv.url), { now });
    recv.faults = Array(REPLICA_STALL_AFTER_REJECTIONS).fill("413");
    const waits: number[] = [];
    for (let i = 0; i < REPLICA_STALL_AFTER_REJECTIONS; i += 1) {
      clock += 2 * 60 * 60_000;
      check(`h: 413 #${i + 1} → failed`, (await rej.tick()) === "failed");
      waits.push(rej.nextDelayMs("failed"));
    }
    check("h: rejected batch → stalled with its code", rej.status().stalled?.reason === "batch_too_large", rej.status());
    check("h: rejected batch → backoff grows", waits[waits.length - 1] > waits[0], waits);
    check("h: stalled sender does not retry early", (await rej.tick()) === "backoff");
    clock += 2 * 60 * 60_000;
    check("h: receiver accepts again → synced, stall cleared", (await rej.tick()) === "synced" && rej.status().stalled === null, rej.status());

    // Deployment switched off on the cloud → stalled at once (no retry storm).
    await master.put("products", ent("inactive1"));
    recv.faults = ["403"];
    clock += 2 * 60 * 60_000;
    check("h: 403 → failed", (await rej.tick()) === "failed");
    check("h: 403 deployment_inactive → stalled immediately", rej.status().stalled?.reason === "deployment_inactive", rej.status());
    check("h: 403 → retry only after backoff", (await rej.tick()) === "backoff");
    clock += 2 * 60 * 60_000;
    check("h: deployment active again → synced", (await rej.tick()) === "synced");

    // Receiver error text echoing rows is never stored or logged.
    await master.put("products", ent("leak2", { name: MARK }));
    recv.faults = ["500-leak"];
    clock += 2 * 60 * 60_000;
    check("h: 500 with free text → failed", (await rej.tick()) === "failed");
    check("h: free-text error stored as http code only", rej.status().lastError === "http_500", rej.status().lastError);
    clock += 2 * 60 * 60_000;
    check("h: then synced", (await rej.tick()) === "synced");
  } finally {
    console.error = origErr;
    console.log = origLog;
    console.warn = origWarn;
    if (stdoutBefore === undefined) delete process.env.KIT_LOG_STDOUT;
    else process.env.KIT_LOG_STDOUT = stdoutBefore;
  }
  const pushLines = lines.filter((l) => l.includes("replica_push."));
  check("h: sender logged its failures", pushLines.length >= 5, pushLines.length);
  check("h: no row content in any log line", !lines.some((l) => l.includes(MARK) || l.includes("pinHash")), lines.filter((l) => l.includes(MARK)));
  check("h: log lines are short", pushLines.every((l) => l.length < 300), pushLines.map((l) => l.length));
}

// ------------------------------------------------------------------ (g) receiver holds another generation
{
  await master.replicaResnapshot(); // master starts a new generation (as after restore)
  const posts = recv.posts.length;
  const out = await pusher.tick();
  check("g: generation mismatch → resync-required, nothing sent", out === "resync-required" && recv.posts.length === posts, out);
  check("g: flag persisted", pusher.status().resyncRequired?.reason === "generation_changed");
  const again = new ReplicaPusher(master, cfg(recv.url), { now, stateFile: join(dir, "push-state.json") });
  check("g: flag survives restart", again.status().resyncRequired?.reason === "generation_changed");
  check("g: stays stopped until cleared", (await again.tick()) === "resync-required");
}

await recv.stop();
recv.mirror.close();
master.close();
rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`replica-push-test: ${failures.length} gagal, ${passed} lulus`);
  process.exit(1);
}
console.log(`replica-push-test: ${passed} lulus`);
process.exit(0);
