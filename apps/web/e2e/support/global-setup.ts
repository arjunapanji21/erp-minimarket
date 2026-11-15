import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { startStack } from "./stack.ts"

export const STACK_FILE = join(tmpdir(), "kit-e2e-stack.json")

export default async function globalSetup() {
  const { info } = await startStack({ skuCount: Number(process.env.E2E_SKU ?? 3000) })
  writeFileSync(STACK_FILE, JSON.stringify(info))
}
