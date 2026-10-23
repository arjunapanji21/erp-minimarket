import type { LicensePayload, LicenseStatus } from './types.ts'

export function getLicenseStatus(payload: LicensePayload, now?: number): LicenseStatus {
  const nowSec = now ?? Math.floor(Date.now() / 1000)
  const secondsLeft = payload.expiresAt - nowSec
  return {
    isLicensed: secondsLeft > 0,
    isExpired: secondsLeft <= 0,
    daysRemaining: Math.max(0, Math.ceil(secondsLeft / 86_400)),
    expiresAt: payload.expiresAt,
    expiresAtIso: new Date(payload.expiresAt * 1000).toISOString(),
    features: [...payload.features],
    edition: payload.edition,
    licensee: payload.licensee,
  }
}

export function hasFeature(status: LicenseStatus | null, feature: string): boolean {
  return !!status?.isLicensed && status.features.includes(feature)
}

export const CLOCK_ROLLBACK_TOLERANCE_SEC = 300

/**
 * Anti-rollback sederhana: bila jam perangkat mundur jauh melewati timestamp
 * terakhir yang pernah dilihat (disimpan adapter), tolak sebagai clock-rollback.
 * Ini mitigasi ringan, bukan DRM — lihat docs/licensing.md.
 */
export function checkClockRollback(
  lastSeenAt: number | null,
  now?: number,
  toleranceSec = CLOCK_ROLLBACK_TOLERANCE_SEC,
): { ok: true } | { ok: false; reason: 'clock-rollback'; skewSec: number } {
  const nowSec = now ?? Math.floor(Date.now() / 1000)
  if (lastSeenAt === null || !Number.isFinite(lastSeenAt)) return { ok: true }
  if (nowSec + toleranceSec < lastSeenAt) {
    return { ok: false, reason: 'clock-rollback', skewSec: lastSeenAt - nowSec }
  }
  return { ok: true }
}

export function nextLastSeenAt(lastSeenAt: number | null, now?: number): number {
  const nowSec = now ?? Math.floor(Date.now() / 1000)
  return Math.max(lastSeenAt ?? 0, nowSec)
}
