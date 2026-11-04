import type { PublicOwnerDailyPoint } from "@/lib/public-site"

/** Sparkline SVG ringan dari deret omzet harian (tanpa chart library). */
export function OwnerDailySparkline({
  series,
}: {
  series: PublicOwnerDailyPoint[]
}) {
  if (!series.length) {
    return (
      <p className="text-xs text-muted-foreground">Belum ada deret harian.</p>
    )
  }

  const width = 400
  const height = 96
  const pad = 4
  const values = series.map((p) => p.revenue)
  const max = Math.max(...values, 1)
  const step = series.length > 1 ? (width - pad * 2) / (series.length - 1) : 0

  const points = series.map((p, i) => {
    const x = pad + i * step
    const y = height - pad - (p.revenue / max) * (height - pad * 2)
    return `${x},${y}`
  })
  const line = points.join(" ")
  const area = `${pad},${height - pad} ${line} ${pad + (series.length - 1) * step},${height - pad}`

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-24 w-full"
      preserveAspectRatio="none"
      role="img"
      aria-label="Grafik omzet harian"
    >
      <defs>
        <linearGradient id="ownerDashFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={area} fill="url(#ownerDashFill)" />
      <polyline
        points={line}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
