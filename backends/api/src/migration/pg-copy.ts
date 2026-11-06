import type { Readable } from "node:stream";
import { createInterface } from "node:readline";

/** Baris COPY hasil `pg_restore -f -` (bukan data personal di log). */
export async function forEachPgCopy(
  input: Readable,
  onRow: (table: string, columns: string[], values: Array<string | null>) => void | Promise<void>,
  onBytes?: (read: number) => void,
): Promise<void> {
  const rl = createInterface({ input, crlfDelay: Infinity });
  let table = "";
  let columns: string[] = [];
  let active = false;
  let read = 0;
  let n = 0;
  for await (const line of rl) {
    read += Buffer.byteLength(line) + 1;
    if (!active) {
      if (line.startsWith("COPY ")) {
        const parsed = parseCopyHeader(line);
        if (parsed) {
          table = parsed.table;
          columns = parsed.columns;
          active = true;
        }
      }
      if (read % (8 << 20) < 200) onBytes?.(read);
      continue;
    }
    if (line === "\\.") {
      active = false;
      table = "";
      columns = [];
      continue;
    }
    const values = line.split("\t").map(unescapeCopy);
    await onRow(table, columns, values);
    n += 1;
    if (n % 4000 === 0) await new Promise((r) => setImmediate(r));
    if (n % 20000 === 0) onBytes?.(read);
  }
  onBytes?.(read);
}

function parseCopyHeader(line: string): { table: string; columns: string[] } | null {
  const m = /^COPY\s+(?:public\.)?([A-Za-z0-9_]+)\s+\((.+)\)\s+FROM stdin/i.exec(line);
  if (!m) return null;
  const columns = m[2]!.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  return { table: m[1]!.toLowerCase(), columns };
}

function unescapeCopy(raw: string): string | null {
  if (raw === "\\N") return null;
  if (!raw.includes("\\")) return raw;
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = raw[i + 1];
    if (n === undefined) break;
    i += 1;
    if (n === "t") out += "\t";
    else if (n === "n") out += "\n";
    else if (n === "r") out += "\r";
    else if (n === "b") out += "\b";
    else if (n === "f") out += "\f";
    else out += n;
  }
  return out;
}
