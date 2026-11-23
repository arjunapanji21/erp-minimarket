/**
 * Owner login attempt limiter (#253 A9). In-memory, per server instance: it caps online
 * password guessing without new dependencies. Platform rate limiting (e.g. a WAF rule on
 * /api/owner/login) can be layered on top for multi-instance deployments.
 *
 * - Per (account, IP): 5 failures within 15 min → locked 15 min.
 * - Per IP (any account): 20 failures within 15 min → locked 15 min.
 * - Per account (any IP): 50 failures within 15 min → locked 15 min (slows distributed guessing).
 * A successful login clears the (account, IP) counter only.
 */
export type LoginLimitRule = { maxFails: number; windowMs: number; lockMs: number }

const MINUTE = 60_000
export const LOGIN_LIMIT_RULES = {
  accountIp: { maxFails: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  ip: { maxFails: 20, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  account: { maxFails: 50, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
} satisfies Record<string, LoginLimitRule>

type Counter = { fails: number; windowStart: number; lockedUntil: number }

const MAX_KEYS = 10_000

export class LoginRateLimiter {
  private readonly counters = new Map<string, Counter>()
  private readonly rules: typeof LOGIN_LIMIT_RULES

  constructor(rules: typeof LOGIN_LIMIT_RULES = LOGIN_LIMIT_RULES) {
    this.rules = rules
  }

  private keys(account: string, ip: string): Array<[string, LoginLimitRule]> {
    const acc = account.trim().toLowerCase()
    return [
      [`ai|${acc}|${ip}`, this.rules.accountIp],
      [`i|${ip}`, this.rules.ip],
      [`a|${acc}`, this.rules.account],
    ]
  }

  /** Milliseconds until the caller may try again; 0 when allowed. */
  retryAfterMs(account: string, ip: string, now = Date.now()): number {
    let wait = 0
    for (const [key] of this.keys(account, ip)) {
      const c = this.counters.get(key)
      if (c && c.lockedUntil > now) wait = Math.max(wait, c.lockedUntil - now)
    }
    return wait
  }

  recordFailure(account: string, ip: string, now = Date.now()): void {
    for (const [key, rule] of this.keys(account, ip)) {
      let c = this.counters.get(key)
      if (!c || now - c.windowStart > rule.windowMs) c = { fails: 0, windowStart: now, lockedUntil: 0 }
      c.fails += 1
      if (c.fails >= rule.maxFails) {
        c.lockedUntil = now + rule.lockMs
        c.fails = 0
        c.windowStart = now
      }
      this.counters.delete(key)
      this.counters.set(key, c)
    }
    this.prune(now)
  }

  recordSuccess(account: string, ip: string): void {
    this.counters.delete(this.keys(account, ip)[0][0])
  }

  private prune(now: number): void {
    if (this.counters.size <= MAX_KEYS) return
    for (const [key, c] of this.counters) {
      if (c.lockedUntil <= now) this.counters.delete(key)
      if (this.counters.size <= MAX_KEYS) return
    }
    // Still full (all locked): drop the oldest entries.
    for (const key of this.counters.keys()) {
      this.counters.delete(key)
      if (this.counters.size <= MAX_KEYS) return
    }
  }
}

/** Client IP from the proxy headers set by the hosting platform; "unknown" when absent. */
export function clientIpFrom(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")
  const first = forwarded?.split(",")[0]?.trim()
  return first || headers.get("x-real-ip")?.trim() || "unknown"
}

export const ownerLoginLimiter = new LoginRateLimiter()
