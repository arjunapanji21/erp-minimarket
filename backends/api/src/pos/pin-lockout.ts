/**
 * Kunci percobaan PIN (#22). PIN 4–6 digit hanya 10^4–10^6 kemungkinan, jadi kunci
 * harus membesar (eskalasi) agar tebakan berulang tidak realistis, dan untuk request
 * dari internet kuncinya per (username, IP) agar penyerang tidak bisa mengunci PIN
 * kasir/owner di LAN. Plafon per username untuk semua IP remote menahan penyerang
 * yang berganti IP.
 */
/** Error code for a temporarily locked PIN (HTTP 429); clients must not unpair on it (#253 A5). */
export const PIN_LOCKED_CODE = "PIN_LOCKED";

export type LockoutOptions = {
  maxFails: number;
  /** Lama kunci per tingkat; tingkat terakhir dipakai berulang. */
  stepsMs: number[];
  /** Tingkat turun ke 0 bila tidak ada kegagalan selama ini. */
  decayMs?: number;
  maxKeys?: number;
};

type State = { count: number; lockedUntil: number; level: number; last: number };

export class PinLockout {
  private readonly states = new Map<string, State>();
  private readonly decayMs: number;
  private readonly maxKeys: number;

  constructor(private readonly opts: LockoutOptions) {
    this.decayMs = opts.decayMs ?? 24 * 3_600_000;
    this.maxKeys = opts.maxKeys ?? 5000;
  }

  /** Sisa ms kunci (0 = tidak terkunci). */
  remainingMs(key: string, now = Date.now()): number {
    const s = this.states.get(key);
    return s && s.lockedUntil > now ? s.lockedUntil - now : 0;
  }

  fail(key: string, now = Date.now()): void {
    let s = this.states.get(key);
    if (!s) {
      if (this.states.size >= this.maxKeys) this.prune(now);
      s = { count: 0, lockedUntil: 0, level: 0, last: now };
    }
    if (now - s.last > this.decayMs) s = { count: 0, lockedUntil: 0, level: 0, last: now };
    // Setelah masa kunci lewat, hitungan mulai lagi tetapi tingkat tetap naik.
    const count = s.lockedUntil > 0 && s.lockedUntil <= now ? 1 : s.count + 1;
    if (count >= this.opts.maxFails) {
      const step = this.opts.stepsMs[Math.min(s.level, this.opts.stepsMs.length - 1)]!;
      this.states.set(key, { count, lockedUntil: now + step, level: s.level + 1, last: now });
      return;
    }
    this.states.set(key, { count, lockedUntil: 0, level: s.level, last: now });
  }

  reset(key: string): void {
    this.states.delete(key);
  }

  private prune(now: number): void {
    for (const [k, v] of this.states) {
      if (v.lockedUntil <= now && now - v.last > 10 * 60_000) this.states.delete(k);
    }
    // Masih penuh: buang yang tertua agar memori tetap terbatas (kunci aktif ikut hilang → fail-open
    // hanya setelah 5000 kunci unik; dibatasi juga oleh rate limit IP di remote-hardening).
    if (this.states.size >= this.maxKeys) {
      const oldest = this.states.keys().next().value;
      if (oldest !== undefined) this.states.delete(oldest);
    }
  }
}

export type PinOrigin = { remote: boolean; ip: string };

export const LAN_PIN_STEPS_MS = [60_000, 5 * 60_000, 15 * 60_000];
export const REMOTE_PIN_STEPS_MS = [60_000, 5 * 60_000, 15 * 60_000, 3_600_000];
