import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_STORE, type DataStore } from "../database";
import { backupsDirOf } from "../system/backups";
import { logEvent } from "../system/logger";
import { REPLICA_MAX_BATCH_BYTES, replicaLogEnabled, type ReplicaBatch } from "./replica-log";

/**
 * Cloud replica sender (pilot, design: erp-lunakeras docs/design-cloud-backup-token.md §3, §6).
 * Runs on the master PC only (the change log exists only where `KIT_REPLICA_LOG=true`).
 *
 * One tick: `GET {url}/state` (receiver cursor) → pull a batch after that cursor from the local log
 * (≤ 1 MB, ends on a transaction boundary) → `POST {url}/batches` → receiver commits and answers
 * `{ackSeq}` → only then prune the local log up to `ackSeq`. A lost answer means the same batch is
 * sent again from the receiver cursor; the receiver skips rows it already has (idempotent).
 *
 * Config (env; values are never logged):
 *   KIT_REPLICA_LOG=true              change log + sender on (off = nothing runs)
 *   KIT_REPLICA_PUSH_URL              https://…/api/v1/store-replica (http only for localhost tests)
 *   KIT_REPLICA_PUSH_TOKEN            per-store token (lkrp_…)
 *   KIT_REPLICA_PUSH_INTERVAL_MIN     5–15, default 10 (± 2 min jitter)
 *
 * Pilot policy (owner decision): the log may grow to 100 MB while offline. Past that the sender only
 * flags "full resync needed" and logs it; it never starts a full resend on its own. A moved epoch,
 * another generation on the receiver, or a pruned gap also flag it and stop sending.
 *
 * Cashier safety: ticks run on an unref'd timer, never inside a request; every failure (offline,
 * rejected, crashed) is caught here, logged as one short line and retried with capped exponential
 * backoff. A batch the receiver keeps rejecting shows up as `stalled` in the status endpoint instead
 * of being retried at high frequency. Logs carry codes and counts only, never row contents.
 */

export const REPLICA_PUSH_URL_ENV = "KIT_REPLICA_PUSH_URL";
export const REPLICA_PUSH_TOKEN_ENV = "KIT_REPLICA_PUSH_TOKEN";
export const REPLICA_PUSH_INTERVAL_ENV = "KIT_REPLICA_PUSH_INTERVAL_MIN";
export const REPLICA_LOG_LIMIT_BYTES = 100 * 1024 * 1024;

const MINUTE = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
/** Per tick cap (~50 MB); the rest goes in quick follow-up ticks so one tick never hogs the PC. */
const MAX_BATCHES_PER_TICK = 50;
const FOLLOW_UP_MS = 30_000;
const BACKOFF_BASE_MS = MINUTE;
const BACKOFF_MAX_MS = 60 * MINUTE;
/** Consecutive rejections of a batch (4xx other than 409/429) before the sender reports `stalled`. */
export const REPLICA_STALL_AFTER_REJECTIONS = 3;
/** Consecutive failures of any kind (incl. offline, ~3 h with the backoff) before `stalled`. */
export const REPLICA_STALL_AFTER_FAILURES = 8;
/** The log-size scan reads the whole log: only run it once the backlog is big enough to matter. */
const LOG_SIZE_CHECK_MIN_ROWS = 20_000;

export type ReplicaPushConfig = {
  baseUrl: string;
  token: string;
  intervalMs: number;
  maxBatchBytes: number;
  logLimitBytes: number;
  /** Skip the log-size scan while fewer rows are pending (default 20 000; tests use 0). */
  logSizeCheckMinRows?: number;
};

export type ResyncReason = "epoch_changed" | "generation_changed" | "pruned" | "ahead" | "log_over_limit";

export type ReplicaPushState = {
  lastSuccessAt: string | null;
  lastAckSeq: number | null;
  lastError: string | null;
  failures: number;
  /** Consecutive rejections by the receiver (HTTP 4xx except 409/429); reset on success. */
  rejections?: number;
  /** First failure of the current failure streak (null while healthy). */
  failingSince?: string | null;
  /** Set = needs an operator decision (full resync); delta sending stops except for `log_over_limit`. */
  resyncRequired: { reason: ResyncReason; at: string; detail?: string } | null;
};

/** Set = sending is stuck and needs attention (shown in `GET /system/replica-log/status`). */
export type ReplicaPushStall = { reason: string; since: string | null; failures: number } | null;

export type PushOutcome =
  | "disabled"
  | "skipped"
  | "backoff"
  | "synced"
  | "more"
  | "offline"
  | "failed"
  | "unauthorized"
  | "resync-required";

export function loadReplicaPushConfig(
  env: NodeJS.ProcessEnv = process.env,
): { enabled: false } | { enabled: "invalid"; problems: string[] } | { enabled: true; config: ReplicaPushConfig } {
  if ((env.KIT_REPLICA_LOG ?? "").trim().toLowerCase() !== "true") return { enabled: false };
  const rawUrl = String(env[REPLICA_PUSH_URL_ENV] ?? "").trim();
  const token = String(env[REPLICA_PUSH_TOKEN_ENV] ?? "").trim();
  if (!rawUrl && !token) return { enabled: false }; // change log on, nowhere to send yet
  const problems: string[] = [];
  let baseUrl = "";
  try {
    const url = new URL(rawUrl);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) problems.push(`${REPLICA_PUSH_URL_ENV} harus https`);
    baseUrl = url.toString().replace(/\/+$/, "");
  } catch {
    problems.push(`${REPLICA_PUSH_URL_ENV} tidak valid`);
  }
  if (!token) problems.push(`${REPLICA_PUSH_TOKEN_ENV} kosong`);
  if (problems.length) return { enabled: "invalid", problems };
  const minutes = Number(env[REPLICA_PUSH_INTERVAL_ENV] ?? 10);
  const clamped = Number.isFinite(minutes) ? Math.min(15, Math.max(5, minutes)) : 10;
  return {
    enabled: true,
    config: { baseUrl, token, intervalMs: clamped * MINUTE, maxBatchBytes: REPLICA_MAX_BATCH_BYTES, logLimitBytes: REPLICA_LOG_LIMIT_BYTES },
  };
}

class PushHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown>,
    readonly retryAfterMs: number | null,
  ) {
    super(`HTTP ${status} ${code}`);
  }
}

class PushNetworkError extends Error {}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type ReplicaPusherDeps = {
  fetch?: FetchLike;
  now?: () => number;
  random?: () => number;
  /** JSON file for flags/last success (null = memory only). */
  stateFile?: string | null;
};

const EMPTY_STATE: ReplicaPushState = {
  lastSuccessAt: null,
  lastAckSeq: null,
  lastError: null,
  failures: 0,
  rejections: 0,
  failingSince: null,
  resyncRequired: null,
};

/** Error codes from the receiver are logged/stored only when they look like a code (never free text). */
function safeCode(value: unknown, status: number): string {
  return typeof value === "string" && /^[a-z][a-z0-9_]{0,47}$/.test(value) ? value : `http_${status}`;
}

/** Name/code of a local error, never its message (messages may quote data). */
function errorCodeOf(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return `internal:${code}`;
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string" && /^[A-Za-z]{1,40}$/.test(name)) return `internal:${name}`;
  }
  return "internal";
}

/** Core sender, no Nest/timers (tested directly). */
export class ReplicaPusher {
  private running = false;
  private retryNotBefore = 0;
  private unauthorized = false;
  private state: ReplicaPushState;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(
    private readonly db: DataStore,
    private readonly cfg: ReplicaPushConfig,
    private readonly deps: ReplicaPusherDeps = {},
  ) {
    this.fetchFn = deps.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.state = this.loadState();
  }

  status(): ReplicaPushState & { retryNotBefore: string | null; stalled: ReplicaPushStall } {
    return {
      ...this.state,
      retryNotBefore: this.retryNotBefore > this.now() ? new Date(this.retryNotBefore).toISOString() : null,
      stalled: this.stall(),
    };
  }

  /** Stuck = token refused, resync needed, the same batch keeps being rejected, or a long failure streak. */
  private stall(): ReplicaPushStall {
    const s = this.state;
    const since = s.failingSince ?? null;
    if (this.unauthorized) return { reason: "token_invalid", since, failures: s.failures };
    if (s.resyncRequired && s.resyncRequired.reason !== "log_over_limit") {
      return { reason: `resync_required:${s.resyncRequired.reason}`, since: s.resyncRequired.at, failures: s.failures };
    }
    if (s.lastError === "deployment_inactive") return { reason: "deployment_inactive", since, failures: s.failures };
    if ((s.rejections ?? 0) >= REPLICA_STALL_AFTER_REJECTIONS) return { reason: s.lastError ?? "rejected", since, failures: s.failures };
    if (s.failures >= REPLICA_STALL_AFTER_FAILURES) return { reason: s.lastError ?? "failing", since, failures: s.failures };
    return null;
  }

  /** Operator cleared the resync condition (e.g. after a manual resnapshot + receiver reset). */
  clearResync(): void {
    this.state = { ...this.state, resyncRequired: null };
    this.retryNotBefore = 0;
    this.saveState();
  }

  /** Delay before the next tick for a given outcome (interval ± 2 min, follow-up, or backoff). */
  nextDelayMs(outcome: PushOutcome): number {
    if (outcome === "more") return FOLLOW_UP_MS;
    if (outcome === "offline" || outcome === "failed" || outcome === "backoff") {
      return Math.max(FOLLOW_UP_MS, this.retryNotBefore - this.now());
    }
    return this.cfg.intervalMs + Math.round((this.random() * 2 - 1) * 2 * MINUTE);
  }

  async tick(): Promise<PushOutcome> {
    if (!replicaLogEnabled() || !this.db.replicaPull || !this.db.replicaAck || !this.db.replicaStatus) return "disabled";
    if (this.unauthorized) return "unauthorized"; // token rejected: wait for a new token (restart)
    if (this.running) return "skipped";
    if (this.now() < this.retryNotBefore) return "backoff";
    this.running = true;
    try {
      return await this.run();
    } catch (error) {
      return this.onError(error);
    } finally {
      this.running = false;
    }
  }

  private async run(): Promise<PushOutcome> {
    const local = await this.db.replicaStatus!();
    if (!local) return "disabled";
    if (this.state.resyncRequired && this.state.resyncRequired.reason !== "log_over_limit") return "resync-required";
    if (local.epoch !== local.dbEpoch) return this.flagResync("epoch_changed", `log ${local.epoch}, db ${local.dbEpoch}`);
    await this.checkLogSize(local.pendingRows);

    const remote = await this.request("GET", "/state");
    const remoteGeneration = typeof remote.generation === "string" ? remote.generation : null;
    if (remoteGeneration && (remoteGeneration !== local.generation || Number(remote.epoch) !== local.epoch)) {
      return this.flagResync("generation_changed", "penerima memegang generasi/epoch lain");
    }
    let cursor = toSeq(remote.ackSeq) ?? 0;
    let mismatches = 0;
    for (let sent = 0; sent < MAX_BATCHES_PER_TICK; ) {
      const batch = await this.db.replicaPull!(cursor, this.cfg.maxBatchBytes);
      if (batch.gap) return this.flagResync(batch.gap === "epoch" ? "epoch_changed" : batch.gap, `kursor ${cursor}`);
      let ack: number;
      try {
        ack = this.ackOf(await this.request("POST", "/batches", batch), batch);
      } catch (error) {
        if (error instanceof PushHttpError && error.status === 409 && error.code === "cursor_mismatch" && mismatches < 2) {
          mismatches += 1;
          cursor = toSeq(error.body.ackSeq) ?? cursor;
          continue; // receiver is elsewhere (lost answer earlier): resume from its cursor
        }
        if (error instanceof PushHttpError && error.status === 409 && error.code === "epoch_changed") {
          return this.flagResync("generation_changed", "penerima menolak generasi ini");
        }
        throw error;
      }
      // Receiver committed everything ≤ ack: only now may the master prune its log.
      await this.db.replicaAck!(ack);
      cursor = ack;
      sent += 1;
      if (!batch.hasMore) return this.onSynced(ack);
    }
    this.onSynced(cursor);
    return "more";
  }

  private ackOf(body: Record<string, unknown>, batch: ReplicaBatch): number {
    const ack = toSeq(body.ackSeq);
    if (ack === null || ack < batch.afterSeq || ack > batch.toSeq) {
      throw new PushHttpError(502, "bad_ack", {}, null); // never prune on an answer we do not understand
    }
    return ack;
  }

  private async checkLogSize(pendingRows: number): Promise<void> {
    if (!this.db.query) return;
    // Normal operation keeps the log small; the full scan only runs for a real backlog (offline days).
    if (pendingRows < (this.cfg.logSizeCheckMinRows ?? LOG_SIZE_CHECK_MIN_ROWS)) return;
    const [row] = await this.db.query(
      "SELECT COALESCE(SUM(LENGTH(pk) + COALESCE(LENGTH(body), 0) + COALESCE(LENGTH(meta), 0)), 0) AS n FROM replica_log",
    );
    const bytes = Number((row as unknown as { n?: number })?.n ?? 0);
    if (bytes > this.cfg.logLimitBytes && !this.state.resyncRequired) {
      // Pilot: flag + log only. Delta catch-up continues (the log is still complete).
      this.flagResync("log_over_limit", `${bytes} byte`);
    }
  }

  private flagResync(reason: ResyncReason, detail: string): PushOutcome {
    if (this.state.resyncRequired?.reason !== reason) {
      this.state = { ...this.state, resyncRequired: { reason, at: new Date(this.now()).toISOString(), detail } };
      this.saveState();
      logEvent(reason === "log_over_limit" ? "warn" : "error", "replica_push.resync_required", { reason, detail });
    }
    return "resync-required";
  }

  private onSynced(ackSeq: number): PushOutcome {
    this.state = {
      ...this.state,
      lastSuccessAt: new Date(this.now()).toISOString(),
      lastAckSeq: ackSeq,
      lastError: null,
      failures: 0,
      rejections: 0,
      failingSince: null,
    };
    this.retryNotBefore = 0;
    this.saveState();
    return "synced";
  }

  private onError(error: unknown): PushOutcome {
    const failures = this.state.failures + 1;
    const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(failures - 1, 10));
    const jittered = Math.round(backoff * (0.8 + this.random() * 0.4));
    let outcome: PushOutcome = "failed";
    let code = "internal";
    let wait = jittered;
    let rejected = false;
    if (error instanceof PushNetworkError) {
      outcome = "offline";
      code = "offline";
    } else if (error instanceof PushHttpError) {
      code = error.code;
      if (error.status === 401) {
        this.unauthorized = true;
        outcome = "unauthorized";
      }
      rejected = error.status >= 400 && error.status < 500 && error.status !== 409 && error.status !== 429;
      // Retry-After is honoured but capped: the receiver cannot park the sender for days.
      if (error.retryAfterMs !== null) wait = Math.min(BACKOFF_MAX_MS, Math.max(error.retryAfterMs, FOLLOW_UP_MS));
    } else {
      code = errorCodeOf(error);
    }
    this.retryNotBefore = this.now() + wait;
    this.state = {
      ...this.state,
      lastError: code,
      failures,
      rejections: rejected ? (this.state.rejections ?? 0) + 1 : 0,
      failingSince: this.state.failingSince ?? new Date(this.now()).toISOString(),
    };
    this.saveState();
    const stalled = this.stall();
    // One short line per attempt (attempts are spaced by the backoff): code + counters, never data.
    logEvent(outcome === "offline" && !stalled ? "info" : stalled ? "warn" : "error", `replica_push.${outcome}`, {
      code,
      failures,
      retryInMs: wait,
      ...(stalled ? { stalled: stalled.reason } : {}),
    });
    return outcome;
  }

  private async request(method: "GET" | "POST", path: string, body?: unknown): Promise<Record<string, unknown>> {
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await this.fetchFn(`${this.cfg.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.cfg.token}`,
          accept: "application/json",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new PushNetworkError(error instanceof Error ? error.name : "network");
    }
    const text = await res.text().catch(() => "");
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    if (res.status >= 200 && res.status < 300) return parsed;
    const retryAfter = Number(res.headers.get("retry-after"));
    const code = safeCode(parsed.error, res.status);
    throw new PushHttpError(res.status, code, parsed, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null);
  }

  private loadState(): ReplicaPushState {
    const file = this.deps.stateFile;
    if (!file || !existsSync(file)) return { ...EMPTY_STATE };
    try {
      return { ...EMPTY_STATE, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<ReplicaPushState>) };
    } catch {
      return { ...EMPTY_STATE };
    }
  }

  private saveState(): void {
    const file = this.deps.stateFile;
    if (!file) return;
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(this.state, null, 2));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      logEvent("error", "replica_push.state_write_failed", { code: errorCodeOf(error) });
    }
  }
}

function toSeq(value: unknown): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Nest wrapper: schedules ticks on the master PC. The app never waits on (or fails because of) it. */
@Injectable()
export class ReplicaPushService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  readonly pusher: ReplicaPusher | null;

  constructor(@Inject(DATA_STORE) db: DataStore) {
    const loaded = loadReplicaPushConfig();
    if (loaded.enabled === "invalid") logEvent("error", "replica_push.config_invalid", { problems: loaded.problems });
    if (loaded.enabled !== true) {
      this.pusher = null;
      return;
    }
    const dir = backupsDirOf(db);
    this.pusher = new ReplicaPusher(db, loaded.config, { stateFile: dir ? join(dir, "replica-push-state.json") : null });
  }

  onModuleInit(): void {
    if (!this.pusher) return;
    logEvent("info", "replica_push.enabled", {});
    this.schedule(60_000);
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    if (this.stopped || !this.pusher) return;
    this.timer = setTimeout(() => void this.runOnce(), delayMs);
    this.timer.unref();
  }

  private async runOnce(): Promise<void> {
    const pusher = this.pusher!;
    let outcome: PushOutcome = "failed";
    try {
      outcome = await pusher.tick();
    } catch (error) {
      logEvent("error", "replica_push.tick_crashed", { code: errorCodeOf(error) });
    }
    if (outcome === "disabled" || outcome === "unauthorized") return; // flag off or token rejected: stop until restart
    this.schedule(pusher.nextDelayMs(outcome));
  }

  status(): ReturnType<ReplicaPusher["status"]> | null {
    return this.pusher?.status() ?? null;
  }
}
