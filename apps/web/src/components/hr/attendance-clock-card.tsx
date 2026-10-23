"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  CameraIcon,
  CircleCheckIcon,
  Loader2Icon,
  LocateFixedIcon,
  LogInIcon,
  LogOutIcon,
  MapPinIcon,
  MapPinOffIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { SelfieDialog } from "@/components/hr/selfie-dialog"
import {
  ATTENDANCE_GEOFENCE_EVENT,
  ATTENDANCE_GEOFENCE_KEY,
  geofenceConfigured,
  loadAttendanceGeofenceSettings,
  matchGeofence,
  type AttendanceGeofenceSettings,
} from "@/lib/attendance-geofence-store"
import {
  ATTENDANCE_UPDATED_EVENT,
  clockAttendance,
  loadAttendanceStore,
  persistAttendanceStore,
  todayAttendanceForEmployee,
  todayStr,
  type AttendanceRecord,
} from "@/lib/attendance-store"
import { accuracyLabel, formatDistance, type Coords } from "@/lib/geo"
import { useTx } from "@/lib/i18n"
import { loadEmployees, type Employee } from "@/lib/employees-store"
import { cn } from "@/lib/utils"
import { Link } from "react-router-dom"

type GeoPhase = "locating" | "ready" | "denied" | "unavailable" | "timeout" | "error"

type GeoState = {
  phase: GeoPhase
  coords: Coords | null
}

function formatHm(value?: string): string {
  return value || "—"
}

export function AttendanceClockCard({
  employees: employeesProp,
}: {
  employees?: Employee[]
}) {
  const tx = useTx()
  const [employees, setEmployees] = useState<Employee[]>(
    () => employeesProp ?? loadEmployees().filter((e) => e.status === "active"),
  )
  const [employeeId, setEmployeeId] = useState(() => employees[0]?.id ?? "")
  const [settings, setSettings] = useState<AttendanceGeofenceSettings>(() =>
    loadAttendanceGeofenceSettings(),
  )
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | undefined>()
  const [geo, setGeo] = useState<GeoState>({ phase: "locating", coords: null })
  const [pending, setPending] = useState(false)
  const [selfieFor, setSelfieFor] = useState<"in" | "out" | null>(null)
  const watchRef = useRef<number | null>(null)

  const refreshRecord = useCallback((empId: string) => {
    const store = loadAttendanceStore()
    setTodayRecord(todayAttendanceForEmployee(store.attendance, empId))
  }, [])

  useEffect(() => {
    if (employeesProp) {
      setEmployees(employeesProp.filter((e) => e.status === "active"))
    }
  }, [employeesProp])

  useEffect(() => {
    if (!employeeId && employees[0]) setEmployeeId(employees[0].id)
  }, [employees, employeeId])

  useEffect(() => {
    if (employeeId) refreshRecord(employeeId)
  }, [employeeId, refreshRecord])

  useEffect(() => {
    const reload = () => {
      setSettings(loadAttendanceGeofenceSettings())
      if (employeeId) refreshRecord(employeeId)
    }
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === ATTENDANCE_GEOFENCE_KEY ||
        e.key === "starter.hr.attendance-leaves" ||
        e.key === null
      ) {
        reload()
      }
    }
    window.addEventListener(ATTENDANCE_GEOFENCE_EVENT, reload)
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, reload)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(ATTENDANCE_GEOFENCE_EVENT, reload)
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, reload)
      window.removeEventListener("storage", onStorage)
    }
  }, [employeeId, refreshRecord])

  const stopWatch = useCallback(() => {
    if (watchRef.current !== null && typeof navigator !== "undefined") {
      navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
    }
  }, [])

  const startWatch = useCallback(() => {
    stopWatch()
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeo({ phase: "unavailable", coords: null })
      return
    }
    setGeo((prev) => ({ ...prev, phase: prev.coords ? prev.phase : "locating" }))
    watchRef.current = navigator.geolocation.watchPosition(
      (position) => {
        setGeo({
          phase: "ready",
          coords: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyM: Math.round(position.coords.accuracy ?? 0),
          },
        })
      },
      (error) => {
        setGeo((prev) => {
          if (error.code === error.PERMISSION_DENIED) {
            return { phase: "denied", coords: null }
          }
          if (prev.coords) return prev
          return {
            phase: error.code === error.TIMEOUT ? "timeout" : "unavailable",
            coords: null,
          }
        })
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }, [stopWatch])

  useEffect(() => {
    startWatch()
    return stopWatch
  }, [startWatch, stopWatch])

  const employee = useMemo(
    () => employees.find((e) => e.id === employeeId),
    [employees, employeeId],
  )

  const workplaceReady = geofenceConfigured(settings)
  const match = useMemo(() => {
    if (!geo.coords || !workplaceReady) {
      return { inRange: false, nearest: null, distanceM: null as number | null }
    }
    return matchGeofence(geo.coords, settings.points)
  }, [geo.coords, settings.points, workplaceReady])

  const accuracyTooLow =
    !!geo.coords && geo.coords.accuracyM > settings.maxAccuracyM
  /** Geofence required ⇒ must have points and be inside one. */
  const geofenceOk =
    !settings.requireGeofence || (workplaceReady && match.inRange)
  const locationOk = !!geo.coords && !accuracyTooLow && geofenceOk
  const canIn = !!employee && locationOk && !todayRecord?.checkIn && !pending
  const canOut =
    !!employee &&
    locationOk &&
    !!todayRecord?.checkIn &&
    !todayRecord?.checkOut &&
    !pending

  function buildProof(selfieDataUrl?: string) {
    if (!geo.coords) throw new Error("No GPS")
    return {
      lat: geo.coords.lat,
      lng: geo.coords.lng,
      accuracyM: geo.coords.accuracyM,
      geofenceId: match.nearest?.id,
      geofenceName: match.nearest?.name,
      selfieDataUrl,
    }
  }

  function submit(mode: "in" | "out", selfieDataUrl?: string) {
    if (!employee || !geo.coords) return
    if (settings.requireSelfie && !selfieDataUrl) {
      setSelfieFor(mode)
      return
    }
    setPending(true)
    try {
      const store = loadAttendanceStore()
      const result = clockAttendance(store, {
        mode,
        employeeId: employee.id,
        employeeName: employee.name,
        department: employee.department,
        workStart: settings.workStart,
        proof: buildProof(selfieDataUrl),
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      persistAttendanceStore(result)
      setTodayRecord(todayAttendanceForEmployee(result.attendance, employee.id))
      toast.success(
        mode === "in"
          ? tx("Clocked in", "Berhasil clock-in")
          : tx("Clocked out", "Berhasil clock-out"),
      )
    } finally {
      setPending(false)
      setSelfieFor(null)
    }
  }

  const acc = geo.coords ? accuracyLabel(geo.coords.accuracyM) : null

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardDescription className="flex items-center gap-1.5">
          <LocateFixedIcon className="size-3.5" />
          {tx("Clock in / out", "Clock-in / clock-out")}
        </CardDescription>
        <CardTitle className="text-lg">
          {tx("Geofence + selfie attendance", "Absensi geofence + selfie")}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {todayStr()} · {tx("Work starts", "Jam masuk")} {settings.workStart}
        </p>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="clock-employee">{tx("Employee", "Karyawan")}</Label>
          <Select value={employeeId} onValueChange={setEmployeeId}>
            <SelectTrigger id="clock-employee" className="w-full max-w-md">
              <SelectValue placeholder={tx("Select employee", "Pilih karyawan")} />
            </SelectTrigger>
            <SelectContent>
              {employees.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name} · {e.department}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {todayRecord?.checkIn ? (
            <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
              <CircleCheckIcon className="size-3.5" />
              {tx("In", "Masuk")} {formatHm(todayRecord.checkIn)}
            </Badge>
          ) : (
            <Badge variant="secondary">{tx("Not clocked in", "Belum clock-in")}</Badge>
          )}
          {todayRecord?.checkOut ? (
            <Badge variant="outline" className="gap-1">
              <LogOutIcon className="size-3.5" />
              {tx("Out", "Pulang")} {formatHm(todayRecord.checkOut)}
            </Badge>
          ) : null}
          {todayRecord?.status === "late" ? (
            <Badge variant="outline" className="border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400">
              {tx("Late", "Terlambat")}
            </Badge>
          ) : null}
        </div>

        <div
          className={cn(
            "rounded-lg border px-3 py-3 text-sm",
            geo.phase === "ready" && locationOk && "border-emerald-500/30 bg-emerald-500/5",
            (geo.phase === "denied" ||
              accuracyTooLow ||
              (settings.requireGeofence && !geofenceOk)) &&
              "border-amber-500/30 bg-amber-500/5",
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="grid gap-1">
              <p className="flex items-center gap-1.5 font-medium">
                {geo.phase === "ready" && geofenceOk ? (
                  <MapPinIcon className="size-4 text-emerald-600" />
                ) : (
                  <MapPinOffIcon className="size-4 text-muted-foreground" />
                )}
                {geo.phase === "locating"
                  ? tx("Getting location…", "Mengambil lokasi…")
                  : geo.phase === "denied"
                    ? tx("Location permission denied", "Izin lokasi ditolak")
                    : geo.phase === "unavailable" || geo.phase === "timeout"
                      ? tx("Location unavailable", "Lokasi tidak tersedia")
                      : settings.requireGeofence
                        ? match.inRange
                          ? tx("Inside geofence", "Di dalam geofence")
                          : workplaceReady
                            ? tx("Outside geofence", "Di luar geofence")
                            : tx("Geofence not configured", "Geofence belum dikonfigurasi")
                        : tx("Location ready", "Lokasi siap")}
              </p>
              {geo.coords ? (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {geo.coords.lat.toFixed(5)}, {geo.coords.lng.toFixed(5)}
                  {acc
                    ? ` · ${tx(acc.labelEn, acc.labelId)} (±${geo.coords.accuracyM} m)`
                    : null}
                  {match.distanceM != null && match.nearest
                    ? ` · ${formatDistance(match.distanceM)} → ${match.nearest.name}`
                    : null}
                </p>
              ) : null}
              {settings.requireGeofence && !workplaceReady ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  {tx(
                    "No workplace geofence configured yet.",
                    "Belum ada geofence lokasi kerja.",
                  )}{" "}
                  <Link to="/settings?tab=attendance-location" className="underline underline-offset-2">
                    {tx("Configure in Settings", "Atur di Settings")}
                  </Link>
                </p>
              ) : null}
              {accuracyTooLow ? (
                <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                  <TriangleAlertIcon className="size-3.5" />
                  {tx(
                    `GPS accuracy must be ≤ ${settings.maxAccuracyM} m`,
                    `Akurasi GPS harus ≤ ${settings.maxAccuracyM} m`,
                  )}
                </p>
              ) : null}
            </div>
            <Button type="button" size="sm" variant="outline" onClick={startWatch}>
              <RefreshCwIcon data-icon="inline-start" />
              {tx("Refresh GPS", "Muat ulang GPS")}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!canIn} onClick={() => submit("in")}>
            {pending ? (
              <Loader2Icon className="animate-spin" data-icon="inline-start" />
            ) : (
              <LogInIcon data-icon="inline-start" />
            )}
            {tx("Clock in", "Clock-in")}
            {settings.requireSelfie ? <CameraIcon className="ms-1 size-3.5 opacity-70" /> : null}
          </Button>
          <Button type="button" variant="outline" disabled={!canOut} onClick={() => submit("out")}>
            <LogOutIcon data-icon="inline-start" />
            {tx("Clock out", "Clock-out")}
            {settings.requireSelfie ? <CameraIcon className="ms-1 size-3.5 opacity-70" /> : null}
          </Button>
        </div>

        {(todayRecord?.checkInProof?.selfieDataUrl || todayRecord?.checkOutProof?.selfieDataUrl) ? (
          <div className="flex flex-wrap gap-3">
            {todayRecord.checkInProof?.selfieDataUrl ? (
              <div className="grid gap-1">
                <p className="text-xs text-muted-foreground">{tx("Check-in selfie", "Selfie masuk")}</p>
                <img
                  src={todayRecord.checkInProof.selfieDataUrl}
                  alt=""
                  className="size-20 rounded-md border object-cover"
                />
              </div>
            ) : null}
            {todayRecord.checkOutProof?.selfieDataUrl ? (
              <div className="grid gap-1">
                <p className="text-xs text-muted-foreground">{tx("Check-out selfie", "Selfie pulang")}</p>
                <img
                  src={todayRecord.checkOutProof.selfieDataUrl}
                  alt=""
                  className="size-20 rounded-md border object-cover"
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>

      <SelfieDialog
        open={selfieFor !== null}
        onOpenChange={(open) => {
          if (!open) setSelfieFor(null)
        }}
        title={
          selfieFor === "out"
            ? tx("Clock-out selfie", "Selfie clock-out")
            : tx("Clock-in selfie", "Selfie clock-in")
        }
        onConfirm={(dataUrl) => {
          if (selfieFor) submit(selfieFor, dataUrl)
        }}
      />
    </Card>
  )
}
