#!/usr/bin/env node
/**
 * Cek dependensi DLL statis sebuah .exe Windows (PE import table) — tanpa dumpbin.
 *
 *   node scripts/pe-deps.mjs <dir> [exe=pg_restore.exe]
 *
 * Menelusuri closure impor mulai dari <dir>/<exe>. DLL non-sistem yang tidak ada
 * di <dir> → exit 1. Ini mencegah STATUS_DLL_NOT_FOUND (0xC0000135 / 3221225781)
 * di PC toko yang tidak punya VC++ Redistributable atau PostgreSQL terpasang.
 * Runner CI punya VC++ runtime di System32, jadi `--version` saja tidak cukup.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** DLL bawaan Windows 10/11 (termasuk UCRT api-ms-win-crt-*). */
const SYSTEM_DLLS = new Set([
  "kernel32.dll", "kernelbase.dll", "ntdll.dll", "advapi32.dll", "user32.dll", "gdi32.dll",
  "shell32.dll", "shlwapi.dll", "ole32.dll", "oleaut32.dll", "comdlg32.dll", "comctl32.dll",
  "ws2_32.dll", "wsock32.dll", "secur32.dll", "crypt32.dll", "bcrypt.dll", "ncrypt.dll",
  "wldap32.dll", "msvcrt.dll", "ucrtbase.dll", "rpcrt4.dll", "userenv.dll", "version.dll",
  "winmm.dll", "iphlpapi.dll", "dnsapi.dll", "netapi32.dll", "psapi.dll", "dbghelp.dll",
  "imm32.dll", "uxtheme.dll", "winspool.drv", "normaliz.dll", "wininet.dll", "winhttp.dll",
  "setupapi.dll", "cfgmgr32.dll", "powrprof.dll", "mpr.dll", "sspicli.dll", "dwmapi.dll",
  "oleacc.dll", "uiautomationcore.dll", "msimg32.dll", "usp10.dll", "gdiplus.dll",
]);

export function isSystemDll(name) {
  const n = name.toLowerCase();
  return SYSTEM_DLLS.has(n) || n.startsWith("api-ms-win-") || n.startsWith("ext-ms-");
}

/** Nama DLL dari import directory statis (bukan delay-load). */
export function peImports(buf) {
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new Error("bukan file MZ/PE");
  const pe = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(pe) !== 0x00004550) throw new Error("signature PE tidak valid");
  const coff = pe + 4;
  const numSections = buf.readUInt16LE(coff + 2);
  const optSize = buf.readUInt16LE(coff + 16);
  const opt = coff + 20;
  const magic = buf.readUInt16LE(opt);
  const ddBase = opt + (magic === 0x20b ? 112 : 96);
  const importRva = buf.readUInt32LE(ddBase + 8);
  if (!importRva) return [];
  const secBase = opt + optSize;
  const sections = [];
  for (let i = 0; i < numSections; i++) {
    const s = secBase + i * 40;
    sections.push({
      va: buf.readUInt32LE(s + 12),
      vsize: Math.max(buf.readUInt32LE(s + 8), buf.readUInt32LE(s + 16)),
      raw: buf.readUInt32LE(s + 20),
    });
  }
  const off = (rva) => {
    const s = sections.find((x) => rva >= x.va && rva < x.va + x.vsize);
    if (!s) throw new Error(`RVA 0x${rva.toString(16)} di luar section`);
    return rva - s.va + s.raw;
  };
  const names = [];
  for (let d = off(importRva); ; d += 20) {
    const nameRva = buf.readUInt32LE(d + 12);
    if (!nameRva && !buf.readUInt32LE(d)) break;
    const start = off(nameRva);
    const end = buf.indexOf(0, start);
    names.push(buf.toString("latin1", start, end));
  }
  return names;
}

/** @returns {{ closure: string[], missing: { dll: string, from: string }[] }} */
export function checkDeps(dir, exe = "pg_restore.exe") {
  const present = new Map(readdirSync(dir).map((f) => [f.toLowerCase(), f]));
  if (!present.has(exe.toLowerCase())) throw new Error(`${exe} tidak ada di ${dir}`);
  const seen = new Set();
  const missing = [];
  const queue = [exe.toLowerCase()];
  while (queue.length) {
    const cur = queue.pop();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const dll of peImports(readFileSync(join(dir, present.get(cur))))) {
      const n = dll.toLowerCase();
      if (present.has(n)) queue.push(n);
      else if (!isSystemDll(n)) missing.push({ dll: n, from: cur });
    }
  }
  return { closure: [...seen].sort(), missing };
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop());
if (isMain) {
  const [dir, exe = "pg_restore.exe"] = process.argv.slice(2);
  if (!dir || !existsSync(dir)) {
    console.error("usage: node scripts/pe-deps.mjs <dir> [exe]");
    process.exit(2);
  }
  const { closure, missing } = checkDeps(dir, exe);
  console.log(`==> ${exe} closure (${closure.length}): ${closure.join(", ")}`);
  if (missing.length) {
    for (const m of missing) console.error(`MISSING: ${m.dll} (dibutuhkan ${m.from})`);
    process.exit(1);
  }
  console.log("==> Semua DLL non-sistem tersedia di folder yang sama");
}
