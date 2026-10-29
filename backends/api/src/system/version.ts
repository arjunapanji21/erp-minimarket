import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Versi aplikasi: env dari shell desktop (Tauri) → package.json API → "dev". */
export function appVersion(): string {
  const env = process.env.KIT_APP_VERSION?.trim();
  if (env) return env;
  for (const rel of ["../../package.json", "../package.json"]) {
    try {
      const pkg = JSON.parse(readFileSync(join(__dirname, rel), "utf8")) as { version?: string; name?: string };
      if (pkg.version && pkg.name === "@starter/api") return `api-${pkg.version}`;
    } catch {
      /* coba berikutnya */
    }
  }
  return "dev";
}
