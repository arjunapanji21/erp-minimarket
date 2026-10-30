/**
 * Pembaca sheet pertama file .xlsx (OOXML) tanpa dependensi SheetJS.
 * Cukup untuk impor Master Item legacy (teks + angka); bukan Excel penuh.
 */

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

function colIndex(ref: string): number {
  const letters = ref.replace(/\d/g, "")
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64)
  return n - 1
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser/runtime tidak mendukung DecompressionStream untuk membaca XLSX")
  }
  const ds = new DecompressionStream("deflate-raw")
  const stream = new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer]).stream().pipeThrough(ds)
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

type ZipEntry = { name: string; compression: number; data: Uint8Array }

async function readZip(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const out = new Map<string, Uint8Array>()
  let offset = 0
  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true)
    if (sig !== 0x04034b50) break
    const compression = view.getUint16(offset + 8, true)
    const compSize = view.getUint32(offset + 18, true)
    const nameLen = view.getUint16(offset + 26, true)
    const extraLen = view.getUint16(offset + 28, true)
    const nameStart = offset + 30
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLen))
    const dataStart = nameStart + nameLen + extraLen
    const compressed = bytes.subarray(dataStart, dataStart + compSize)
    let data: Uint8Array
    if (compression === 0) data = compressed
    else if (compression === 8) data = await inflateRaw(compressed)
    else throw new Error(`Kompresi ZIP ${compression} tidak didukung untuk ${name}`)
    out.set(name, data)
    offset = dataStart + compSize
  }
  return out
}

function parseSharedStrings(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const sis = [...doc.getElementsByTagNameNS(NS, "si")]
  return sis.map((si) =>
    [...si.getElementsByTagNameNS(NS, "t")].map((t) => t.textContent ?? "").join(""),
  )
}

function parseSheetRows(xml: string, shared: string[]): string[][] {
  const doc = new DOMParser().parseFromString(xml, "application/xml")
  const rows: string[][] = []
  for (const row of doc.getElementsByTagNameNS(NS, "row")) {
    const cells = [...row.getElementsByTagNameNS(NS, "c")]
    let maxCol = 0
    const mapped: Array<{ i: number; v: string }> = []
    for (const c of cells) {
      const ref = c.getAttribute("r") ?? "A1"
      const i = colIndex(ref)
      maxCol = Math.max(maxCol, i)
      const t = c.getAttribute("t")
      const vEl = c.getElementsByTagNameNS(NS, "v")[0]
      let val = vEl?.textContent ?? ""
      if (t === "s" && /^\d+$/.test(val)) val = shared[Number(val)] ?? ""
      if (t === "inlineStr") {
        const tEl = c.getElementsByTagNameNS(NS, "t")[0]
        val = tEl?.textContent ?? ""
      }
      mapped.push({ i, v: val })
    }
    const line = Array.from({ length: maxCol + 1 }, () => "")
    for (const m of mapped) line[m.i] = m.v
    if (line.some((c) => c.trim())) rows.push(line)
  }
  return rows
}

/** Baca baris sheet pertama sebagai matriks string (header di baris 0 bila ada). */
export async function readFirstSheetRows(file: Blob): Promise<string[][]> {
  const buffer = await file.arrayBuffer()
  const zip = await readZip(buffer)
  const sharedXml = zip.get("xl/sharedStrings.xml")
  const shared = sharedXml
    ? parseSharedStrings(new TextDecoder().decode(sharedXml))
    : []
  let data = zip.get("xl/worksheets/sheet1.xml")
  if (!data) {
    const alt = [...zip.keys()].find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    if (alt) data = zip.get(alt)
  }
  if (!data) throw new Error("Sheet Excel tidak ditemukan di file .xlsx")
  return parseSheetRows(new TextDecoder().decode(data), shared)
}

export function sheetRowsToCsv(rows: string[][]): string {
  const esc = (v: string) => {
    if (/[",\n]/.test(v)) return `"${v.replace(/"/g, '""')}"`
    return v
  }
  return rows.map((r) => r.map(esc).join(",")).join("\n")
}
