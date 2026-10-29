import type { DataStore } from "../database";
import { readState, writeState } from "./backups";
import { logEvent } from "./logger";

/**
 * R10: jam sistem. Lompatan mundur (jam Windows diubah / baterai CMOS habis) terdeteksi
 * dari `lastSeenAt` yang disimpan di samping database; selisih jam kasir vs master
 * dihitung dari waktu klien yang dikirim saat cek. Semua pesan dalam bahasa kasir.
 */
export const CLOCK_JUMP_TOLERANCE_MS = 2 * 60_000;
export const CLOCK_SKEW_WARN_MS = 5 * 60_000;
export const CLOCK_SKEW_ERROR_MS = 24 * 3_600_000;

export function recordClockSeen(store: DataStore, now = new Date()): { backwardMs: number } {
  const state = readState(store);
  const last = Date.parse(String(state.lastSeenAt ?? ""));
  const t = now.getTime();
  if (Number.isFinite(last) && t < last - CLOCK_JUMP_TOLERANCE_MS) {
    const backwardMs = last - t;
    if (!state.clockJump) {
      writeState(store, { clockJump: { at: now.toISOString(), previous: new Date(last).toISOString(), backwardMs } });
      logEvent("warn", "clock.backward_jump", { previous: new Date(last).toISOString(), now: now.toISOString(), backwardMs });
    }
    return { backwardMs };
  }
  // Jam sudah melewati titik terakhir → lompatan (bila ada) dianggap sudah beres.
  writeState(store, { lastSeenAt: now.toISOString(), ...(state.clockJump ? { clockJump: null } : {}) });
  return { backwardMs: 0 };
}

/** Owner menyatakan jam sekarang benar (mis. jam lama memang terlalu maju). */
export function acknowledgeClock(store: DataStore, now = new Date()): void {
  writeState(store, { lastSeenAt: now.toISOString(), clockJump: null });
  logEvent("info", "clock.acknowledged", { now: now.toISOString() });
}

export function describeSkew(skewMs: number): string {
  const minutes = Math.round(Math.abs(skewMs) / 60_000);
  const span = minutes >= 120 ? `${Math.round(minutes / 60)} jam` : `${minutes} menit`;
  return skewMs > 0 ? `${span} lebih lambat dari PC master` : `${span} lebih cepat dari PC master`;
}
