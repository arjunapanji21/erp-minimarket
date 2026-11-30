import { HttpException } from "@nestjs/common";
import { logEvent } from "../system/logger";
import { redactText } from "../system/redact";

/**
 * Structured, rate-limited log of rejected pushes from devices (POS outbox / sync) into
 * `kit-api.jsonl`, so a stuck cashier queue can be diagnosed from the master's support bundle.
 *
 * - One line per (device, kind, status, reason) per window; repeats are counted in `suppressed`.
 * - Global cap per window so a retry storm cannot flood the log (`dropped` on the next line).
 * - Never logs payloads: only kind, item id, HTTP status, and a redacted, truncated reason.
 */
export type PushRejectEvent = "pos.push_rejected" | "sync.push_rejected";

export type PushRejectInput = {
  event: PushRejectEvent;
  deviceId: string;
  deviceName?: string | null;
  registerCode?: string | null;
  kind: string;
  itemId?: string | null;
  status: number;
  reason: string;
  /** Extra non-secret fields (e.g. counts per reason for a sync batch). */
  extra?: Record<string, unknown>;
};

type LogSink = (level: "info" | "warn" | "error", event: string, data: Record<string, unknown>) => void;

const REASON_MAX = 200;

/** Reason text safe for the log: secrets/PII masked (support-bundle filter), one line, truncated. */
export function safeReason(raw: unknown): string {
  const text = redactText(String(raw ?? "").replace(/\s+/g, " ").trim());
  return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text;
}

/** Stable grouping key: ids, numbers, and quoted values removed so the same cause dedupes. */
export function reasonGroup(reason: string): string {
  return reason
    .toLowerCase()
    .replace(/"[^"]*"/g, "#")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/g, "#")
    .replace(/[a-z0-9_-]*\d[a-z0-9_.-]*/g, "#")
    .slice(0, 80);
}

/** HTTP status + message of whatever a handler threw (non-HTTP errors count as 500). */
export function describeRejection(error: unknown): { status: number; reason: string } {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    let message: unknown = error.message;
    if (response && typeof response === "object") {
      const m = (response as { message?: unknown }).message;
      message = Array.isArray(m) ? m.join("; ") : (m ?? message);
    } else if (typeof response === "string") {
      message = response;
    }
    return { status: error.getStatus(), reason: safeReason(message) };
  }
  return { status: 500, reason: safeReason(error instanceof Error ? error.message : error) };
}

export class PushRejectLogger {
  private readonly last = new Map<string, { at: number; suppressed: number }>();
  private windowStart = 0;
  private inWindow = 0;
  private dropped = 0;

  constructor(
    private readonly opts: { windowMs: number; maxPerWindow: number } = { windowMs: 60_000, maxPerWindow: 30 },
    private readonly sink: LogSink = logEvent,
  ) {}

  /** Returns true when a line was written. */
  report(input: PushRejectInput, now = Date.now()): boolean {
    const reason = safeReason(input.reason);
    const key = [input.event, input.deviceId, input.kind, input.status, reasonGroup(reason)].join("|");
    const prev = this.last.get(key);
    if (prev && now - prev.at < this.opts.windowMs) {
      prev.suppressed += 1;
      return false;
    }
    if (now - this.windowStart >= this.opts.windowMs) {
      this.windowStart = now;
      this.inWindow = 0;
    }
    if (this.inWindow >= this.opts.maxPerWindow) {
      this.dropped += 1;
      return false;
    }
    this.inWindow += 1;
    const suppressed = prev?.suppressed ?? 0;
    const dropped = this.dropped;
    this.dropped = 0;
    this.last.set(key, { at: now, suppressed: 0 });
    this.prune(now);
    this.sink(input.status >= 500 ? "error" : "warn", input.event, {
      deviceId: input.deviceId,
      deviceName: input.deviceName ?? null,
      registerCode: input.registerCode ?? null,
      kind: input.kind,
      itemId: input.itemId ? String(input.itemId).slice(0, 80) : null,
      status: input.status,
      reason,
      ...(suppressed > 0 ? { suppressed } : {}),
      ...(dropped > 0 ? { dropped } : {}),
      ...(input.extra ?? {}),
    });
    return true;
  }

  private prune(now: number): void {
    if (this.last.size <= 500) return;
    for (const [key, value] of this.last) {
      if (now - value.at >= this.opts.windowMs * 10) this.last.delete(key);
    }
  }
}

/** Process-wide instance used by the POS and sync controllers. */
export const pushRejectLog = new PushRejectLogger();
