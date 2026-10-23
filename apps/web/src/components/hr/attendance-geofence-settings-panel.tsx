"use client"

import { useEffect, useState } from "react"
import { LocateFixedIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Switch } from "@starter/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { useTx } from "@/lib/i18n"
import {
  ATTENDANCE_GEOFENCE_EVENT,
  createGeofencePoint,
  DEFAULT_GEOFENCE_RADIUS_M,
  loadAttendanceGeofenceSettings,
  MAX_GEOFENCE_POINTS,
  persistAttendanceGeofenceSettings,
  type AttendanceGeofencePoint,
  type AttendanceGeofenceSettings,
} from "@/lib/attendance-geofence-store"

export function AttendanceGeofenceSettingsPanel() {
  const tx = useTx()
  const [settings, setSettings] = useState<AttendanceGeofenceSettings>(() =>
    loadAttendanceGeofenceSettings(),
  )
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    const refresh = () => setSettings(loadAttendanceGeofenceSettings())
    window.addEventListener(ATTENDANCE_GEOFENCE_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(ATTENDANCE_GEOFENCE_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  function save(next: AttendanceGeofenceSettings) {
    setSettings(next)
    if (!persistAttendanceGeofenceSettings(next)) {
      toast.error(tx("Could not save settings", "Gagal menyimpan pengaturan"))
      return
    }
    toast.success(tx("Attendance location saved", "Lokasi absensi disimpan"))
  }

  function updatePoint(id: string, patch: Partial<AttendanceGeofencePoint>) {
    save({
      ...settings,
      points: settings.points.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    })
  }

  function removePoint(id: string) {
    save({ ...settings, points: settings.points.filter((p) => p.id !== id) })
  }

  function addPoint(lat: number, lng: number, name?: string) {
    if (settings.points.length >= MAX_GEOFENCE_POINTS) {
      toast.message(
        tx(
          `Maximum ${MAX_GEOFENCE_POINTS} geofence points`,
          `Maksimal ${MAX_GEOFENCE_POINTS} titik geofence`,
        ),
      )
      return
    }
    try {
      const point = createGeofencePoint({
        lat,
        lng,
        name: name || `${tx("Workplace", "Lokasi kerja")} ${settings.points.length + 1}`,
        radiusM: DEFAULT_GEOFENCE_RADIUS_M,
      })
      save({ ...settings, points: [...settings.points, point] })
    } catch {
      toast.error(tx("Invalid coordinates", "Koordinat tidak valid"))
    }
  }

  function addBlank() {
    addPoint(-6.2, 106.816666, tx("New workplace", "Lokasi baru"))
  }

  function useMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error(tx("Geolocation not available", "Geolokasi tidak tersedia"))
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false)
        addPoint(pos.coords.latitude, pos.coords.longitude, tx("Current location", "Lokasi saat ini"))
      },
      () => {
        setLocating(false)
        toast.error(tx("Could not read GPS", "Tidak bisa membaca GPS"))
      },
      { enableHighAccuracy: true, timeout: 20000 },
    )
  }

  return (
    <div className="grid max-w-3xl gap-8">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">
          {tx("Attendance location (geofence)", "Lokasi absensi (geofence)")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {tx(
            "Define workplace radii for HR clock-in. Employees must be inside a point when geofence is required. Visible only while the HR module is enabled.",
            "Tentukan radius lokasi kerja untuk clock-in HR. Karyawan harus berada di dalam titik jika geofence diwajibkan. Hanya tampil saat modul HR aktif.",
          )}
        </p>
      </div>

      <div className="grid gap-4 rounded-lg border p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label>{tx("Require geofence", "Wajib geofence")}</Label>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Block clock-in/out outside configured radii (needs at least one point).",
                "Blokir clock-in/out di luar radius (perlu minimal satu titik).",
              )}
            </p>
          </div>
          <Switch
            checked={settings.requireGeofence}
            onCheckedChange={(v) => save({ ...settings, requireGeofence: v })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label>{tx("Require selfie", "Wajib selfie")}</Label>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Capture a camera photo on every clock-in and clock-out.",
                "Ambil foto kamera pada setiap clock-in dan clock-out.",
              )}
            </p>
          </div>
          <Switch
            checked={settings.requireSelfie}
            onCheckedChange={(v) => save({ ...settings, requireSelfie: v })}
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="att-work-start">{tx("Work start", "Jam masuk")}</Label>
            <Input
              id="att-work-start"
              type="time"
              value={settings.workStart}
              onChange={(e) => save({ ...settings, workStart: e.target.value || "09:00" })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="att-max-acc">
              {tx("Max GPS accuracy (m)", "Akurasi GPS maks (m)")}
            </Label>
            <Input
              id="att-max-acc"
              type="number"
              min={30}
              max={500}
              value={settings.maxAccuracyM}
              onChange={(e) =>
                save({
                  ...settings,
                  maxAccuracyM: Math.round(Number(e.target.value) || 120),
                })
              }
            />
          </div>
        </div>
      </div>

      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">
            {tx("Geofence points", "Titik geofence")}{" "}
            <span className="text-muted-foreground font-normal">
              ({settings.points.length}/{MAX_GEOFENCE_POINTS})
            </span>
          </h4>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={useMyLocation} disabled={locating}>
              <LocateFixedIcon data-icon="inline-start" />
              {locating
                ? tx("Locating…", "Mencari…")
                : tx("Add current GPS", "Tambah GPS saat ini")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={addBlank}
              disabled={settings.points.length >= MAX_GEOFENCE_POINTS}
            >
              <PlusIcon data-icon="inline-start" />
              {tx("Add point", "Tambah titik")}
            </Button>
          </div>
        </div>

        {settings.points.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-8 text-center text-sm text-muted-foreground">
            {tx(
              "No points yet. Add your office coordinates or use current GPS.",
              "Belum ada titik. Tambah koordinat kantor atau pakai GPS saat ini.",
            )}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx("Name", "Nama")}</TableHead>
                  <TableHead>Lat</TableHead>
                  <TableHead>Lng</TableHead>
                  <TableHead>{tx("Radius (m)", "Radius (m)")}</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {settings.points.map((point) => (
                  <TableRow key={point.id}>
                    <TableCell>
                      <Input
                        value={point.name}
                        onChange={(e) => updatePoint(point.id, { name: e.target.value })}
                        className="min-w-32"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        step="any"
                        value={point.lat}
                        onChange={(e) =>
                          updatePoint(point.id, { lat: Number(e.target.value) })
                        }
                        className="w-28 font-mono text-xs"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        step="any"
                        value={point.lng}
                        onChange={(e) =>
                          updatePoint(point.id, { lng: Number(e.target.value) })
                        }
                        className="w-28 font-mono text-xs"
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        type="number"
                        min={20}
                        max={5000}
                        value={point.radiusM}
                        onChange={(e) =>
                          updatePoint(point.id, {
                            radiusM: Math.round(Number(e.target.value) || DEFAULT_GEOFENCE_RADIUS_M),
                          })
                        }
                        className="w-24"
                      />
                    </TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label={tx("Remove", "Hapus")}
                        onClick={() => removePoint(point.id)}
                      >
                        <Trash2Icon className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  )
}
