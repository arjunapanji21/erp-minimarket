"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { CameraIcon, CameraOffIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { useTx } from "@/lib/i18n"

/** Target selfie JPEG size (bytes) — keep localStorage lean. */
const TARGET_BYTES = 120 * 1024

type Phase = "starting" | "live" | "captured" | "error"

function cameraErrorMessage(error: unknown, tx: (en: string, id: string) => string): string {
  const name = error instanceof DOMException ? error.name : ""
  if (name === "NotAllowedError" || name === "SecurityError") {
    return tx(
      "Camera permission denied. Allow camera access for this site, then try again.",
      "Izin kamera ditolak. Izinkan akses kamera untuk situs ini, lalu coba lagi.",
    )
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return tx("No camera found on this device.", "Kamera tidak ditemukan pada perangkat ini.")
  }
  if (name === "NotReadableError") {
    return tx(
      "Camera is in use by another app. Close it and try again.",
      "Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi.",
    )
  }
  return tx(
    "Camera could not be opened. Try again or use another browser.",
    "Kamera tidak dapat dibuka. Coba lagi atau gunakan peramban lain.",
  )
}

function captureJpeg(
  video: HTMLVideoElement,
): { dataUrl: string; bytes: number } | null {
  const sourceW = video.videoWidth
  const sourceH = video.videoHeight
  if (!sourceW || !sourceH) return null

  let width = Math.min(640, sourceW)
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")
  if (!context) return null

  let best: { dataUrl: string; bytes: number } | null = null
  for (let attempt = 0; attempt < 4; attempt++) {
    const height = Math.round((sourceH / sourceW) * width)
    canvas.width = width
    canvas.height = height
    context.drawImage(video, 0, 0, width, height)
    for (const quality of [0.78, 0.68, 0.58, 0.48, 0.4]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality)
      const bytes = Math.round(((dataUrl.length - 23) * 3) / 4)
      best = { dataUrl, bytes }
      if (bytes <= TARGET_BYTES) return best
    }
    width = Math.max(240, Math.round(width * 0.78))
  }
  return best
}

export function SelfieDialog({
  open,
  onOpenChange,
  onConfirm,
  title,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Compressed JPEG data URL ready to persist. */
  onConfirm: (dataUrl: string) => void
  title?: string
}) {
  const tx = useTx()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [phase, setPhase] = useState<Phase>("starting")
  const [message, setMessage] = useState("")
  const [photo, setPhoto] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const attachVideo = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element
    if (element && streamRef.current && element.srcObject !== streamRef.current) {
      element.srcObject = streamRef.current
      void element.play().catch(() => undefined)
    }
  }, [])

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  useEffect(() => {
    if (!open) return
    let cancelled = false

    async function start() {
      setPhase("starting")
      setPhoto(null)
      setMessage("")
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setPhase("error")
        setMessage(
          tx(
            "Camera is not available in this browser. Use a modern browser over a secure connection.",
            "Kamera tidak tersedia di peramban ini. Buka lewat peramban terbaru dengan sambungan aman.",
          ),
        )
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          void video.play().catch(() => undefined)
        }
        setPhase("live")
      } catch (error) {
        if (cancelled) return
        setPhase("error")
        setMessage(cameraErrorMessage(error, tx))
      }
    }

    void start()
    return () => {
      cancelled = true
      stopStream()
    }
  }, [open, attempt, stopStream, tx])

  function takePhoto() {
    const video = videoRef.current
    if (!video) return
    const shot = captureJpeg(video)
    if (!shot) {
      setMessage(
        tx(
          "Photo not ready. Wait for the camera, then try again.",
          "Foto belum siap. Tunggu kamera menyala sejenak lalu coba lagi.",
        ),
      )
      return
    }
    setPhoto(shot.dataUrl)
    setPhase("captured")
    stopStream()
  }

  function confirm() {
    if (!photo) return
    onConfirm(photo)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-3 p-4 sm:p-5">
        <DialogHeader>
          <DialogTitle>
            {title ?? tx("Attendance selfie", "Foto selfie absensi")}
          </DialogTitle>
          <DialogDescription>
            {tx(
              "Make sure your face is clear and lighting is adequate.",
              "Pastikan wajah terlihat jelas dan pencahayaan cukup.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-zinc-900">
          <video
            ref={attachVideo}
            playsInline
            muted
            autoPlay
            className={`size-full -scale-x-100 object-cover ${phase === "live" ? "" : "hidden"}`}
          />
          {phase === "captured" && photo ? (
            <img src={photo} alt="" className="size-full object-cover" />
          ) : null}
          {phase === "starting" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-200">
              <Loader2Icon className="size-6 animate-spin" />
              <p className="text-sm">{tx("Starting camera", "Menyalakan kamera")}</p>
            </div>
          ) : null}
          {phase === "error" ? (
            <div
              role="alert"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-5 text-center text-zinc-200"
            >
              <CameraOffIcon className="size-7" />
              <p className="text-sm">{message}</p>
            </div>
          ) : null}
        </div>

        {phase === "live" && message ? (
          <p className="text-xs text-amber-600 dark:text-amber-400">{message}</p>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          {phase === "captured" ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAttempt((n) => n + 1)}
              >
                <RefreshCwIcon data-icon="inline-start" />
                {tx("Retake", "Ulangi")}
              </Button>
              <Button type="button" onClick={confirm}>
                {tx("Use photo", "Gunakan foto")}
              </Button>
            </>
          ) : phase === "error" ? (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {tx("Close", "Tutup")}
              </Button>
              <Button type="button" onClick={() => setAttempt((n) => n + 1)}>
                <RefreshCwIcon data-icon="inline-start" />
                {tx("Try again", "Coba lagi")}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {tx("Cancel", "Batal")}
              </Button>
              <Button type="button" onClick={takePhoto} disabled={phase !== "live"}>
                <CameraIcon data-icon="inline-start" />
                {tx("Take photo", "Ambil foto")}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
