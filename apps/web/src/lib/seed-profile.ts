/**
 * Profil seed klien (client.config.json → seedProfile).
 * `blank` = tidak pernah inject data demo; UI mulai kosong.
 *
 * Override build: VITE_SEED_PROFILE=demo|blank
 */

export type SeedProfile = "blank" | "demo"

const fromEnv = (import.meta.env.VITE_SEED_PROFILE ?? "blank").trim().toLowerCase()

export function getSeedProfile(): SeedProfile {
  return fromEnv === "demo" ? "demo" : "blank"
}

export function isSeedBlank(): boolean {
  return getSeedProfile() === "blank"
}
