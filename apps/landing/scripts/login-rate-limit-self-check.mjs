// #253 A9: owner login limiter. Jalankan: node apps/landing/scripts/login-rate-limit-self-check.mjs
import assert from "node:assert/strict"
import { clientIpFrom, LoginRateLimiter } from "../src/lib/login-rate-limit.ts"

let n = 0
const ok = (cond, label) => {
  assert.equal(cond, true, label)
  n += 1
}

const lim = new LoginRateLimiter()
let t = 1_000_000
for (let i = 0; i < 4; i += 1) lim.recordFailure("Owner", "1.1.1.1", t)
ok(lim.retryAfterMs("owner", "1.1.1.1", t) === 0, "4 failures: still allowed")
lim.recordFailure("owner", "1.1.1.1", t)
ok(lim.retryAfterMs("owner", "1.1.1.1", t) === 15 * 60_000, "5th failure locks account+IP for 15 min (case-insensitive)")
ok(lim.retryAfterMs("owner", "2.2.2.2", t) === 0, "other IP for the same account not locked yet")
ok(lim.retryAfterMs("manager", "1.1.1.1", t) === 0, "other account from the same IP not locked yet")
t += 15 * 60_000 + 1
ok(lim.retryAfterMs("owner", "1.1.1.1", t) === 0, "lock expires")

// Per-IP cap across accounts.
const ipLim = new LoginRateLimiter()
for (let i = 0; i < 20; i += 1) ipLim.recordFailure(`user${i}`, "9.9.9.9", t)
ok(ipLim.retryAfterMs("someone-else", "9.9.9.9", t) > 0, "20 failures from one IP lock that IP")
ok(ipLim.retryAfterMs("someone-else", "8.8.8.8", t) === 0, "other IPs unaffected")

// Per-account cap across IPs (distributed guessing).
const accLim = new LoginRateLimiter()
for (let i = 0; i < 50; i += 1) accLim.recordFailure("owner", `10.0.0.${i}`, t)
ok(accLim.retryAfterMs("owner", "10.0.1.1", t) > 0, "50 failures across IPs lock the account")

// Success clears the account+IP counter.
const s = new LoginRateLimiter()
for (let i = 0; i < 4; i += 1) s.recordFailure("owner", "3.3.3.3", t)
s.recordSuccess("owner", "3.3.3.3")
s.recordFailure("owner", "3.3.3.3", t)
ok(s.retryAfterMs("owner", "3.3.3.3", t) === 0, "success resets the account+IP counter")

// Window: old failures expire.
const w = new LoginRateLimiter()
for (let i = 0; i < 4; i += 1) w.recordFailure("owner", "4.4.4.4", t)
w.recordFailure("owner", "4.4.4.4", t + 16 * 60_000)
ok(w.retryAfterMs("owner", "4.4.4.4", t + 16 * 60_000) === 0, "failures outside the window do not count")

ok(clientIpFrom(new Headers({ "x-forwarded-for": "5.5.5.5, 10.0.0.1" })) === "5.5.5.5", "first forwarded IP")
ok(clientIpFrom(new Headers({ "x-real-ip": "6.6.6.6" })) === "6.6.6.6", "x-real-ip fallback")
ok(clientIpFrom(new Headers()) === "unknown", "no headers")

console.log(`login-rate-limit self-check: ${n} checks passed`)
