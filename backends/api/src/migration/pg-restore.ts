import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { Readable } from "node:stream";

const IPOS_TABLES = [
  "tbl_item",
  "tbl_itemsatuanjml",
  "tbl_itemstok",
  "tbl_itemhj",
  "tbl_itemjenis",
  "tbl_itemmerek",
  "tbl_supel",
  "tbl_kantor",
  "tbl_ikhd",
  "tbl_ikdt",
  "tbl_imhd",
  "tbl_imdt",
];

/** `KIT_PG_RESTORE` (binary bawaan installer) lalu `pg_restore` di PATH. */
export function resolvePgRestore(): string {
  const fromEnv = process.env.KIT_PG_RESTORE?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return "pg_restore";
}

export function restoreIposCopy(filePath: string): { stdout: Readable; done: Promise<void> } {
  const bin = resolvePgRestore();
  const args = ["--data-only", "--no-owner", "--no-privileges", "-f", "-"];
  for (const table of IPOS_TABLES) args.push("-t", table);
  args.push(filePath);
  const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    if (stderr.length < 4000) stderr += chunk;
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", (error) => {
      reject(new Error(`pg_restore tidak bisa dijalankan (${bin}). ${error.message}`));
    });
    child.on("close", (code) => {
      if (code === 0 || code === 1) {
        resolve();
        return;
      }
      reject(new Error(`pg_restore gagal (kode ${code}). ${stderr.trim().slice(0, 400)}`));
    });
  });
  return { stdout: child.stdout!, done };
}
