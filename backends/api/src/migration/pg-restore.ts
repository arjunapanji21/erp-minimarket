import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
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

/**
 * Urutan pencarian binary:
 * 1. `KIT_PG_RESTORE` (Tauri set ke `resource_dir/pg/pg_restore.exe`)
 * 2. `../pg/pg_restore(.exe)` di samping `api/main.js` (bundle installer)
 * 3. `pg_restore` di PATH (dev macOS/Linux)
 */
export function resolvePgRestore(entryDir = __dirname): string {
  const fromEnv = process.env.KIT_PG_RESTORE?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const candidates = [
    join(entryDir, "..", "pg", "pg_restore.exe"),
    join(entryDir, "..", "pg", "pg_restore"),
    join(entryDir, "pg", "pg_restore.exe"),
    join(entryDir, "pg", "pg_restore"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return process.platform === "win32" ? "pg_restore.exe" : "pg_restore";
}

export function restoreIposCopy(filePath: string): { stdout: Readable; done: Promise<void> } {
  const bin = resolvePgRestore();
  const args = ["--data-only", "--no-owner", "--no-privileges", "-f", "-"];
  for (const table of IPOS_TABLES) args.push("-t", table);
  args.push(filePath);

  // DLL PostgreSQL Windows di-load dari folder exe — cwd + PATH ke dir itu.
  const binDir = existsSync(bin) ? dirname(bin) : null;
  const env = binDir
    ? {
        ...process.env,
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
      }
    : process.env;

  const child = spawn(bin, args, {
    stdio: ["ignore", "pipe", "pipe"],
    cwd: binDir ?? undefined,
    env,
    windowsHide: true,
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    if (stderr.length < 4000) stderr += chunk;
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", (error) => {
      const hint =
        error.message.includes("ENOENT")
          ? " Binary pg_restore tidak ada di installer — pastikan CI menjalankan package:pg-restore."
          : "";
      reject(new Error(`pg_restore tidak bisa dijalankan (${bin}). ${error.message}.${hint}`));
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
