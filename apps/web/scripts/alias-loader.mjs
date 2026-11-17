// Node loader: resolves "@/..." to src/... (.ts) so lib modules can be self-checked without Vite.
import { pathToFileURL, fileURLToPath } from "node:url"
import { existsSync } from "node:fs"
import { join, dirname } from "node:path"

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src")

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const base = join(src, specifier.slice(2))
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      if (/\.(ts|tsx)$/.test(candidate) && existsSync(candidate)) {
        return next(pathToFileURL(candidate).href, context)
      }
    }
  }
  return next(specifier, context)
}

// Vite-only `import.meta.env` does not exist in plain Node: stub it with an empty object.
export async function load(url, context, next) {
  const result = await next(url, context)
  if (result.source && url.includes("/src/")) {
    const text = String(result.source)
    if (text.includes("import.meta.env")) {
      return { ...result, source: text.replaceAll("import.meta.env", "({})") }
    }
  }
  return result
}
