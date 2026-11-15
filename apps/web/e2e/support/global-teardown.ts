import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { cleanupDir } from "./stack.ts"

export default async function globalTeardown() {
  const file = join(tmpdir(), "kit-e2e-stack.json")
  try {
    const info = JSON.parse(readFileSync(file, "utf8"))
    try {
      process.kill(info.pid)
    } catch {
      /* sudah berhenti */
    }
    await new Promise((r) => setTimeout(r, 300))
    cleanupDir(info.dir)
    rmSync(file, { force: true })
  } catch {
    /* tidak ada stack */
  }
}
