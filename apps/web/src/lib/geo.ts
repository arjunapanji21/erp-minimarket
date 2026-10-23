/** Haversine distance in meters (client-side geofence check). */

export type Coords = { lat: number; lng: number; accuracyM: number }

export function haversineM(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000
  const toRad = Math.PI / 180
  const dLat = (lat2 - lat1) * toRad
  const dLng = (lng2 - lng1) * toRad
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return "—"
  if (meters < 1000) return `${Math.round(meters)} m`
  return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)} km`
}

export function accuracyLabel(accuracyM: number): {
  labelEn: string
  labelId: string
  tone: "success" | "warning" | "destructive"
} {
  if (accuracyM <= 25) {
    return { labelEn: "Good accuracy", labelId: "Akurasi baik", tone: "success" }
  }
  if (accuracyM <= 60) {
    return { labelEn: "Fair accuracy", labelId: "Akurasi cukup", tone: "warning" }
  }
  return {
    labelEn: "Low accuracy",
    labelId: "Akurasi rendah",
    tone: "destructive",
  }
}
