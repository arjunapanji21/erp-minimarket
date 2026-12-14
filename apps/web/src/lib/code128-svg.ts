/**
 * Minimal Code 128B → SVG path (no external barcode dependency).
 * Used by the barcode label sticker and label templates.
 */

const CODE128_PATTERNS: string[] = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232","2331112",
]

const START_B = 104
const STOP = 106

function encodeCode128B(text: string): number[] {
  const codes: number[] = [START_B]
  let checksum = START_B
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i) - 32
    if (code < 0 || code > 95) code = "?".charCodeAt(0) - 32
    codes.push(code)
    checksum += code * (i + 1)
  }
  codes.push(checksum % 103)
  codes.push(STOP)
  return codes
}

/** Build an SVG markup string for a Code 128B barcode. */
export function code128Svg(
  value: string,
  opts?: { height?: number; moduleWidth?: number; includeText?: boolean },
): string {
  const raw = String(value ?? "").trim()
  if (!raw) return ""
  // Keep to Code 128B printable range
  const text = raw.replace(/[^\x20-\x7E]/g, "?")
  const codes = encodeCode128B(text)
  const moduleWidth = opts?.moduleWidth ?? 1.4
  const barHeight = opts?.height ?? 28
  const includeText = opts?.includeText ?? false

  let x = 0
  const rects: string[] = []
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code]
    if (!pattern) continue
    let bar = true
    for (const ch of pattern) {
      const w = Number(ch) * moduleWidth
      if (bar) {
        rects.push(
          `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${barHeight}" fill="#000"/>`,
        )
      }
      x += w
      bar = !bar
    }
  }

  const textH = includeText ? 12 : 0
  const width = Math.ceil(x)
  const height = barHeight + textH
  const textEl = includeText
    ? `<text x="${(width / 2).toFixed(1)}" y="${barHeight + 10}" text-anchor="middle" font-size="9" font-family="monospace">${escapeXml(text)}</text>`
    : ""

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="barcode ${escapeXml(text)}">${rects.join("")}${textEl}</svg>`
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}
