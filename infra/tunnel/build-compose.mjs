#!/usr/bin/env node
// Menghasilkan docker-compose.yml dari docker-compose.template.yml dengan menyisipkan file sumber
// ke `configs.content`. `$` di-escape jadi `$$` karena Compose menginterpolasi `${...}` di content.
//   node build-compose.mjs          tulis docker-compose.yml
//   node build-compose.mjs --check  gagal (exit 1) bila docker-compose.yml tidak sesuai sumber
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(dir, f), "utf8");

export function buildCompose() {
  return read("docker-compose.template.yml").replace(/^([ ]*)#@INLINE:(\S+)$/gm, (_m, indent, file) => {
    const body = read(file).replace(/\$/g, "$$$$").replace(/\r\n/g, "\n").replace(/\n+$/, "");
    return body.split("\n").map((l) => (l ? indent + l : "")).join("\n");
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = join(dir, "docker-compose.yml");
  const next = `${buildCompose()}\n`;
  if (process.argv.includes("--check")) {
    if (!existsSync(out) || readFileSync(out, "utf8") !== next) {
      console.error("docker-compose.yml tidak sesuai sumber — jalankan: node infra/tunnel/build-compose.mjs");
      process.exit(1);
    }
    console.log("docker-compose.yml sesuai sumber");
  } else {
    writeFileSync(out, next);
    console.log(`ditulis: ${out}`);
  }
}
