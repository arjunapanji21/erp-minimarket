import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

/**
 * Pemindai dump teks MySQL/MariaDB (INSERT INTO … VALUES).
 * Hanya baris tabel yang diminta yang diurai; sisanya dilewati.
 * Tidak mencatat nilai sel.
 */
export async function forEachMysqlInsert(
  filePath: string,
  wanted: ReadonlySet<string>,
  onRow: (table: string, values: Array<string | null>) => void | Promise<void>,
  onBytes?: (read: number, size: number) => void,
): Promise<void> {
  const stream = createReadStream(filePath, { encoding: "utf8" });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  let pending = "";
  let table: string | null = null;
  let mode: "seek" | "skip" | "values" = "seek";
  let read = 0;
  let size = 0;
  try {
    size = (stream as unknown as { readableLength?: number }).readableLength ?? 0;
  } catch {
    size = 0;
  }
  const { statSync } = await import("node:fs");
  size = statSync(filePath).size;
  let yielded = 0;

  const consume = async (eof: boolean) => {
    for (;;) {
      if (mode === "seek") {
        const at = pending.toUpperCase().indexOf("INSERT INTO");
        if (at < 0) {
          pending = pending.slice(Math.max(0, pending.length - 16));
          return;
        }
        pending = pending.slice(at);
        const m = /^INSERT\s+INTO\s+`?([A-Za-z0-9_]+)`?/i.exec(pending);
        if (!m) {
          if (!eof && pending.length < 200) return;
          pending = pending.slice(1);
          continue;
        }
        table = m[1]!.toLowerCase();
        const valuesAt = pending.toUpperCase().indexOf("VALUES", m[0].length);
        if (valuesAt < 0) {
          if (!eof) return;
          pending = "";
          return;
        }
        pending = pending.slice(valuesAt + "VALUES".length);
        mode = wanted.has(table) ? "values" : "skip";
        continue;
      }
      if (mode === "skip") {
        const cut = skipStatement(pending);
        if (cut == null) return;
        pending = pending.slice(cut);
        mode = "seek";
        table = null;
        continue;
      }
      const parsed = takeTuples(pending, eof);
      if (parsed.needMore) return;
      pending = pending.slice(parsed.consumed);
      for (const row of parsed.rows) {
        await onRow(table!, row);
        yielded += 1;
        if (yielded % 4000 === 0) await new Promise((r) => setImmediate(r));
      }
      if (parsed.ended) {
        mode = "seek";
        table = null;
      } else if (!eof) {
        return;
      } else {
        mode = "seek";
        table = null;
        return;
      }
    }
  };

  for await (const line of rl) {
    pending += line + "\n";
    read += Buffer.byteLength(line) + 1;
    if (pending.length > 8_000_000 && mode === "seek") {
      pending = pending.slice(-32);
    }
    await consume(false);
    onBytes?.(read, size);
  }
  await consume(true);
}

function skipStatement(text: string): number | null {
  let quote: "'" | '"' | null = null;
  let escape = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (escape) {
        escape = false;
        continue;
      }
      if (c === "\\") {
        escape = true;
        continue;
      }
      if (c === quote) {
        if (text[i + 1] === quote) {
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === ";") return i + 1;
  }
  return null;
}

function takeTuples(
  text: string,
  eof: boolean,
): { rows: Array<Array<string | null>>; consumed: number; ended: boolean; needMore: boolean } {
  const rows: Array<Array<string | null>> = [];
  let i = 0;
  while (i < text.length) {
    while (i < text.length && /[\s,]/.test(text[i]!)) i += 1;
    if (i >= text.length) return { rows, consumed: i, ended: false, needMore: !eof };
    if (text[i] === ";") return { rows, consumed: i + 1, ended: true, needMore: false };
    if (text[i] !== "(") {
      // Sampah di antara tuple — lompat satu karakter agar tidak macet.
      i += 1;
      continue;
    }
    const tuple = parseTuple(text, i);
    if (!tuple) return { rows, consumed: i, ended: false, needMore: !eof };
    rows.push(tuple.values);
    i = tuple.next;
  }
  return { rows, consumed: i, ended: false, needMore: !eof };
}

function parseTuple(text: string, start: number): { values: Array<string | null>; next: number } | null {
  let i = start + 1;
  const values: Array<string | null> = [];
  let field = "";
  let quote: "'" | '"' | null = null;
  let escape = false;
  let bare = true;
  while (i < text.length) {
    const c = text[i]!;
    if (quote) {
      if (escape) {
        field += unescapeMysql(c);
        escape = false;
        i += 1;
        continue;
      }
      if (c === "\\") {
        escape = true;
        i += 1;
        continue;
      }
      if (c === quote) {
        if (text[i + 1] === quote) {
          field += quote;
          i += 2;
          continue;
        }
        quote = null;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      bare = false;
      i += 1;
      continue;
    }
    if (c === ",") {
      values.push(finishField(field, bare));
      field = "";
      bare = true;
      i += 1;
      continue;
    }
    if (c === ")") {
      values.push(finishField(field, bare));
      return { values, next: i + 1 };
    }
    field += c;
    i += 1;
  }
  return null;
}

function unescapeMysql(c: string): string {
  if (c === "n") return "\n";
  if (c === "r") return "\r";
  if (c === "t") return "\t";
  if (c === "0") return "\0";
  return c;
}

function finishField(raw: string, bare: boolean): string | null {
  if (!bare) return raw;
  const t = raw.trim();
  if (!t || /^null$/i.test(t)) return null;
  return t;
}
