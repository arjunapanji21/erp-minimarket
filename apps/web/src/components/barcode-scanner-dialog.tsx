"use client"

import * as React from "react"
import {
  CameraOffIcon,
  FlashlightIcon,
  FlashlightOffIcon,
  ScanBarcodeIcon,
} from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { cn } from "@/lib/utils"

/**
 * Minimal local typings for the Shape Detection API — TS DOM lib does not
 * ship `BarcodeDetector` yet, and we intentionally avoid a global `.d.ts`.
 */
type DetectedBarcode = { rawValue?: string; format?: string }
type BarcodeDetectorInstance = {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>
}
type BarcodeDetectorConstructor = {
  new (options?: { formats?: string[] }): BarcodeDetectorInstance
  getSupportedFormats?: () => Promise<string[]>
}

const PREFERRED_FORMATS = [
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_128",
  "code_39",
  "code_93",
  "codabar",
  "itf",
  "qr_code",
  "data_matrix",
  "pdf417",
  "aztec",
]

const SAME_CODE_COOLDOWN_MS = 3000

type ScannerStatus =
  | "starting"
  | "scanning"
  | "manual-only"
  | "error"

export type BarcodeScannerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Called with the scanned / entered code. Return `true` when the code was
   * handled (dialog closes, single-scan mode); return `false` to keep the
   * scanner open so the cashier can retry.
   */
  onScan: (code: string) => boolean
}

function getBarcodeDetector(): BarcodeDetectorConstructor | undefined {
  if (typeof window === "undefined") return undefined
  return (
    window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }
  ).BarcodeDetector
}

export function BarcodeScannerDialog({
  open,
  onOpenChange,
  onScan,
}: BarcodeScannerDialogProps) {
  const videoRef = React.useRef<HTMLVideoElement>(null)
  const manualInputRef = React.useRef<HTMLInputElement>(null)
  const streamRef = React.useRef<MediaStream | null>(null)
  const intervalRef = React.useRef<number | null>(null)
  const detectingRef = React.useRef(false)
  const lastFiredRef = React.useRef<{ code: string; at: number }>({
    code: "",
    at: 0,
  })
  const onScanRef = React.useRef(onScan)
  onScanRef.current = onScan

  const [status, setStatus] = React.useState<ScannerStatus>("starting")
  const [statusText, setStatusText] = React.useState(
    "Starting camera…",
  )
  const [manualCode, setManualCode] = React.useState("")
  const [torchSupported, setTorchSupported] = React.useState(false)
  const [torchOn, setTorchOn] = React.useState(false)

  const stopCamera = React.useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current)
      intervalRef.current = null
    }
    detectingRef.current = false
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
    setTorchOn(false)
    setTorchSupported(false)
  }, [])

  const handleCode = React.useCallback(
    (rawCode: string) => {
      const code = rawCode.trim()
      if (!code) return
      const now = Date.now()
      if (
        lastFiredRef.current.code === code &&
        now - lastFiredRef.current.at < SAME_CODE_COOLDOWN_MS
      ) {
        return
      }
      lastFiredRef.current = { code, at: now }
      const handled = onScanRef.current(code)
      if (handled) {
        onOpenChange(false)
      } else {
        // Keep the scanner open; prefill manual entry so the cashier can
        // see / edit / retry the exact code that was read.
        setManualCode(code)
        setStatusText(
          `Code "${code}" was not recognized. Try again or enter a code manually.`,
        )
      }
    },
    [onOpenChange],
  )

  React.useEffect(() => {
    if (!open) {
      stopCamera()
      return
    }

    let cancelled = false
    setStatus("starting")
    setStatusText("Starting camera…")
    setManualCode("")
    lastFiredRef.current = { code: "", at: 0 }

    const Detector = getBarcodeDetector()
    const detectorSupported = Boolean(Detector)

    if (!detectorSupported) {
      setStatus("manual-only")
      setStatusText(
        "Live barcode detection isn't supported in this browser. Use the camera preview only as a guide, or type / paste the code below (USB scanners work too).",
      )
      // Fallback mode: manual entry is the primary path — focus it.
      window.setTimeout(() => manualInputRef.current?.focus(), 50)
    }

    const start = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia ||
        !window.isSecureContext
      ) {
        if (!cancelled) {
          setStatus("error")
          setStatusText(
            "Camera isn't available here — camera access needs HTTPS or localhost. You can still type or paste a code below (USB scanners work too).",
          )
          window.setTimeout(() => manualInputRef.current?.focus(), 50)
        }
        return
      }

      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        })
      } catch {
        if (!cancelled) {
          setStatus("error")
          setStatusText(
            "Camera permission was denied or no camera was found. Check the browser permission, or type / paste a code below.",
          )
          window.setTimeout(() => manualInputRef.current?.focus(), 50)
        }
        return
      }

      if (cancelled) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      streamRef.current = stream

      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        try {
          await video.play()
        } catch {
          // Autoplay can race dialog mount; the preview recovers on the
          // next frame in practice, and manual entry remains available.
        }
      }
      if (cancelled) return

      // Torch is only offered when the active track actually supports it.
      const track = stream.getVideoTracks()[0]
      if (track) {
        try {
          const capabilities = (
            track as unknown as {
              getCapabilities?: () => Record<string, unknown>
            }
          ).getCapabilities?.()
          if (capabilities && "torch" in capabilities) {
            setTorchSupported(true)
          }
        } catch {
          setTorchSupported(false)
        }
      }

      if (!detectorSupported || !Detector) return
      if (!cancelled) {
        setStatus("scanning")
        setStatusText("Point the camera at a barcode…")
      }

      let detector: BarcodeDetectorInstance
      try {
        let formats = PREFERRED_FORMATS
        if (Detector.getSupportedFormats) {
          const supported = await Detector.getSupportedFormats()
          const filtered = PREFERRED_FORMATS.filter((f) =>
            supported.includes(f),
          )
          if (filtered.length > 0) formats = filtered
        }
        if (cancelled) return
        detector = new Detector({ formats })
      } catch {
        if (!cancelled) {
          setStatus("manual-only")
          setStatusText(
            "Live barcode detection couldn't start in this browser. Type or paste the code below (USB scanners work too).",
          )
          window.setTimeout(() => manualInputRef.current?.focus(), 50)
        }
        return
      }

      intervalRef.current = window.setInterval(async () => {
        const currentVideo = videoRef.current
        if (
          cancelled ||
          detectingRef.current ||
          !currentVideo ||
          currentVideo.readyState < 2
        ) {
          return
        }
        detectingRef.current = true
        try {
          const results = await detector.detect(currentVideo)
          const code = results
            .map((r) => r.rawValue?.trim())
            .find((value): value is string => Boolean(value))
          if (code && !cancelled) handleCode(code)
        } catch {
          // A failed frame is transient; the next tick retries.
        } finally {
          detectingRef.current = false
        }
      }, 250)
    }

    void start()

    return () => {
      cancelled = true
      stopCamera()
    }
  }, [open, handleCode, stopCamera])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    const next = !torchOn
    try {
      await (
        track as unknown as {
          applyConstraints: (c: unknown) => Promise<void>
        }
      ).applyConstraints({ advanced: [{ torch: next }] })
      setTorchOn(next)
    } catch {
      setTorchSupported(false)
    }
  }

  const submitManual = (event: React.FormEvent) => {
    event.preventDefault()
    handleCode(manualCode)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanBarcodeIcon className="size-5" />
            Scan barcode
          </DialogTitle>
          <DialogDescription>
            Scan a product barcode to add it to the cart, or enter the code
            manually.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-black">
            <video
              ref={videoRef}
              className="size-full object-cover"
              playsInline
              muted
              autoPlay
              aria-label="Camera preview for barcode scanning"
            />
            {status !== "error" ? (
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                aria-hidden
              >
                <div className="relative h-1/2 w-3/4 max-w-72">
                  <span className="absolute top-0 left-0 size-6 rounded-tl-md border-t-4 border-l-4 border-white/90" />
                  <span className="absolute top-0 right-0 size-6 rounded-tr-md border-t-4 border-r-4 border-white/90" />
                  <span className="absolute bottom-0 left-0 size-6 rounded-bl-md border-b-4 border-l-4 border-white/90" />
                  <span className="absolute right-0 bottom-0 size-6 rounded-br-md border-b-4 border-r-4 border-white/90" />
                  <span className="absolute inset-x-2 top-1/2 h-px bg-red-500/80" />
                </div>
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80">
                <CameraOffIcon className="size-8" />
                <span className="text-xs">Camera unavailable</span>
              </div>
            )}
            {torchSupported ? (
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                className="absolute right-2 bottom-2"
                onClick={() => void toggleTorch()}
                aria-label={torchOn ? "Turn flash off" : "Turn flash on"}
                aria-pressed={torchOn}
              >
                {torchOn ? <FlashlightOffIcon /> : <FlashlightIcon />}
              </Button>
            ) : null}
          </div>

          <p
            className={cn(
              "text-sm",
              status === "error"
                ? "text-destructive"
                : "text-muted-foreground",
            )}
            role="status"
            aria-live="polite"
          >
            {statusText}
          </p>

          <form onSubmit={submitManual} className="grid gap-2">
            <Label htmlFor="barcode-manual-code">Enter code manually</Label>
            <div className="flex gap-2">
              <Input
                id="barcode-manual-code"
                ref={manualInputRef}
                value={manualCode}
                onChange={(event) => setManualCode(event.target.value)}
                placeholder="SKU / barcode, then Enter"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="flex-1"
              />
              <Button
                type="submit"
                disabled={!manualCode.trim()}
              >
                Add
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Tip: a USB barcode scanner types the code and presses Enter —
              it works in this field too.
            </p>
          </form>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
