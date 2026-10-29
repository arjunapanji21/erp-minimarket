import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * R10: log terstruktur (JSON Lines) yang berotasi — dibaca teknisi lewat
 * "Ekspor paket support" tanpa perlu datang ke toko. Satu baris = satu kejadian:
 * `{"at","level","event",...data}`. Tidak pernah menulis PIN/token/kunci lisensi
 * (pemanggil hanya mengirim data non-rahasia; paket support tetap disaring lagi).
 */
export const LOG_FILE_NAME = "kit-api.jsonl";
const MAX_BYTES = 2 * 1024 * 1024;
const KEEP = 5;

export type LogLevel = "info" | "warn" | "error";

/** Folder log: `<folder data>/logs` (sama dengan log sidecar Tauri). */
export function logsDir(): string | null {
  const explicit = process.env.KIT_LOG_DIR?.trim();
  if (explicit) return explicit;
  const db = process.env.DATABASE_FILE?.trim();
  if (!db || db === ":memory:") return null;
  return join(dirname(db), "logs");
}

export function logFilePath(): string | null {
  const dir = logsDir();
  return dir ? join(dir, LOG_FILE_NAME) : null;
}

/** Geser `x.jsonl` → `x.jsonl.1` … `x.jsonl.<KEEP>` bila melewati batas ukuran. */
export function rotateIfNeeded(file: string, maxBytes = MAX_BYTES, keep = KEEP): boolean {
  if (!existsSync(file) || statSync(file).size < maxBytes) return false;
  const oldest = `${file}.${keep}`;
  if (existsSync(oldest)) rmSync(oldest, { force: true });
  for (let n = keep - 1; n >= 1; n -= 1) {
    if (existsSync(`${file}.${n}`)) renameSync(`${file}.${n}`, `${file}.${n + 1}`);
  }
  renameSync(file, `${file}.1`);
  return true;
}

export function logEvent(level: LogLevel, event: string, data: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, pid: process.pid, ...data });
  if (level === "error") console.error(line);
  else if (process.env.KIT_LOG_STDOUT !== "false") console.log(line);
  const file = logFilePath();
  if (!file) return;
  try {
    mkdirSync(dirname(file), { recursive: true });
    rotateIfNeeded(file);
    appendFileSync(file, line + "\n");
  } catch {
    /* log tidak boleh menjatuhkan server */
  }
}
