/**
 * HR attendance geofence & clock policy (kit).
 * Only meaningful when the `hr` module is enabled — UI/settings are gated
 * via `useIsErpModuleEnabled("hr")`. Persists independently of leave records.
 */
import { haversineM, type Coords } from "@/lib/geo"

export const ATTENDANCE_GEOFENCE_KEY = "starter.hr.attendance-geofence"
export const ATTENDANCE_GEOFENCE_EVENT = "starter:attendance-geofence-updated"

export const MAX_GEOFENCE_POINTS = 8
export const DEFAULT_GEOFENCE_RADIUS_M = 150
export const DEFAULT_MAX_ACCURACY_M = 120

export type AttendanceGeofencePoint = {
  id: string
  name: string
  lat: number
  lng: number
  radiusM: number
}

export type AttendanceGeofenceSettings = {
  points: AttendanceGeofencePoint[]
  /** When true and points exist, clock requires being inside a radius. */
  requireGeofence: boolean
  /** When true, clock-in/out requires a selfie JPEG (data URL). */
  requireSelfie: boolean
  /** Workday start HH:mm — later clock-in → late. */
  workStart: string
  /** Reject GPS fixes worse than this (meters). */
  maxAccuracyM: number
}

export const DEFAULT_ATTENDANCE_GEOFENCE_SETTINGS: AttendanceGeofenceSettings = {
  points: [],
  requireGeofence: true,
  requireSelfie: true,
  workStart: "09:00",
  maxAccuracyM: DEFAULT_MAX_ACCURACY_M,
}

function createPointId(): string {
  return `geo_${Math.random().toString(36).slice(2, 10)}`
}

function normalizePoint(
  raw: Partial<AttendanceGeofencePoint> & { id?: string },
): AttendanceGeofencePoint | null {
  const lat = Number(raw.lat)
  const lng = Number(raw.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  const radiusM = Math.max(
    20,
    Math.min(5000, Math.round(Number(raw.radiusM) || DEFAULT_GEOFENCE_RADIUS_M)),
  )
  const name = String(raw.name ?? "").trim() || "Workplace"
  return {
    id: String(raw.id || createPointId()),
    name,
    lat,
    lng,
    radiusM,
  }
}

export function loadAttendanceGeofenceSettings(): AttendanceGeofenceSettings {
  try {
    const raw = localStorage.getItem(ATTENDANCE_GEOFENCE_KEY)
    if (!raw) return { ...DEFAULT_ATTENDANCE_GEOFENCE_SETTINGS, points: [] }
    const parsed = JSON.parse(raw) as Partial<AttendanceGeofenceSettings>
    const points = Array.isArray(parsed.points)
      ? parsed.points
          .map((p) => normalizePoint(p as Partial<AttendanceGeofencePoint>))
          .filter((p): p is AttendanceGeofencePoint => Boolean(p))
          .slice(0, MAX_GEOFENCE_POINTS)
      : []
    const workStart = String(parsed.workStart || "09:00").slice(0, 5)
    const maxAccuracyM = Math.max(
      30,
      Math.min(500, Math.round(Number(parsed.maxAccuracyM) || DEFAULT_MAX_ACCURACY_M)),
    )
    return {
      points,
      requireGeofence: parsed.requireGeofence !== false,
      requireSelfie: parsed.requireSelfie !== false,
      workStart: /^\d{2}:\d{2}$/.test(workStart) ? workStart : "09:00",
      maxAccuracyM,
    }
  } catch {
    return { ...DEFAULT_ATTENDANCE_GEOFENCE_SETTINGS, points: [] }
  }
}

export function persistAttendanceGeofenceSettings(
  settings: AttendanceGeofenceSettings,
): boolean {
  const next: AttendanceGeofenceSettings = {
    ...settings,
    points: settings.points
      .map((p) => normalizePoint(p))
      .filter((p): p is AttendanceGeofencePoint => Boolean(p))
      .slice(0, MAX_GEOFENCE_POINTS),
  }
  try {
    localStorage.setItem(ATTENDANCE_GEOFENCE_KEY, JSON.stringify(next))
  } catch {
    return false
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ATTENDANCE_GEOFENCE_EVENT))
  }
  return true
}

export function createGeofencePoint(input: {
  name?: string
  lat: number
  lng: number
  radiusM?: number
}): AttendanceGeofencePoint {
  const point = normalizePoint({
    id: createPointId(),
    name: input.name,
    lat: input.lat,
    lng: input.lng,
    radiusM: input.radiusM,
  })
  if (!point) throw new Error("Invalid coordinates")
  return point
}

export type GeofenceMatch = {
  inRange: boolean
  nearest: AttendanceGeofencePoint | null
  distanceM: number | null
}

/** Nearest point; `inRange` if inside that point's radius (or any point). */
export function matchGeofence(
  coords: Coords,
  points: AttendanceGeofencePoint[],
): GeofenceMatch {
  if (points.length === 0) {
    return { inRange: false, nearest: null, distanceM: null }
  }
  let nearest: AttendanceGeofencePoint | null = null
  let bestDist: number | null = null
  for (const point of points) {
    const dist = haversineM(coords.lat, coords.lng, point.lat, point.lng)
    if (dist <= point.radiusM) {
      return { inRange: true, nearest: point, distanceM: dist }
    }
    if (bestDist == null || dist < bestDist) {
      bestDist = dist
      nearest = point
    }
  }
  return { inRange: false, nearest, distanceM: bestDist }
}

export function geofenceConfigured(settings: AttendanceGeofenceSettings): boolean {
  return settings.points.length > 0
}
