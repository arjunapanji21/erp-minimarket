import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync } from "node:fs";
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

function tailText(file: string, maxBytes: number): string {
  const size = statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

/** Jumlah kejadian `event` di log terstruktur dalam jendela waktu (file aktif + satu rotasi). */
export function countRecentEvents(event: string, withinMs: number, now = Date.now()): number {
  const file = logFilePath();
  if (!file || withinMs <= 0) return 0;
  const cutoff = now - withinMs;
  let count = 0;
  for (const path of [file, `${file}.1`]) {
    if (!existsSync(path)) continue;
    let text = "";
    try {
      text = tailText(path, 512 * 1024);
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line.includes(`"event":"${event}"`)) continue;
      try {
        const row = JSON.parse(line) as { event?: string; at?: string };
        if (row.event !== event) continue;
        const at = Date.parse(String(row.at ?? ""));
        if (Number.isFinite(at) && at >= cutoff) count += 1;
      } catch {
        /* baris rusak */
      }
    }
  }
  return count;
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
