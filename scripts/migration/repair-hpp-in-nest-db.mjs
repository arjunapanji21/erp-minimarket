#!/usr/bin/env node
/** @deprecated Gunakan repair-alfarizqi-nest-db.mjs (HPP + shift dalam satu skrip). */
import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const r = spawnSync(
  process.execPath,
  [path.join(here, "repair-alfarizqi-nest-db.mjs"), ...process.argv.slice(2)],
  { stdio: "inherit" },
)
process.exit(r.status ?? 1)
