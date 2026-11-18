/**
 * #229: procurement document numbers (GR / PO / RFQ) that cannot collide across devices or be
 * reused after a document is deleted.
 * - Master PC keeps the familiar `GR-4001`; any other device tags its numbers with its register
 *   code (`GR-K2-4001`), the same idea as `allocateSaleNo` for receipts.
 * - A per-device high-water mark remembers every number this device has saved, so deleting the
 *   newest document never hands its number out again (a GR number is also the idempotency tag of
 *   its journals — reuse would silently drop the new journal).
 */
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { getRegisterCode } from "@/lib/pos-sales-store"

export type DocPrefix = "GR" | "PO" | "RFQ"

export const DOC_SEQ_KEY = "starter.procurement.doc-seq"

/** Register-code tag for non-master devices; "" on the master. */
export function docNumberDeviceTag(): string {
  return isLanSlaveDevice() ? getRegisterCode() : ""
}

function seqKey(prefix: DocPrefix, tag: string): string {
  return tag ? `${prefix}-${tag}` : prefix
}

function readSeq(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DOC_SEQ_KEY) ?? "{}") as Record<string, number>
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function numberPattern(prefix: DocPrefix, tag: string): RegExp {
  const t = tag.replace(/[^A-Za-z0-9-]/g, "")
  return new RegExp(`^${prefix}-${t ? `${t}-` : ""}(\\d+)$`, "i")
}

/** Highest sequence used for `prefix`/`tag` among `numbers`. */
export function maxDocSeq(prefix: DocPrefix, numbers: string[], tag: string): number {
  const re = numberPattern(prefix, tag)
  let max = 0
  for (const raw of numbers) {
    const match = re.exec(raw.trim())
    if (!match) continue
    const n = Number(match[1])
    if (Number.isFinite(n) && n > max) max = n
  }
  return max
}

/** Next free number: above the listed documents, the remembered high-water mark and `floor`. */
export function nextDocNumber(
  prefix: DocPrefix,
  numbers: string[],
  floor: number,
  tag: string = docNumberDeviceTag(),
): string {
  const remembered = Number(readSeq()[seqKey(prefix, tag)]) || 0
  const max = Math.max(floor, maxDocSeq(prefix, numbers, tag), remembered)
  return `${prefix}-${tag ? `${tag}-` : ""}${max + 1}`
}

/** Record the numbers this device just saved (called from the stores' persist functions). */
export function rememberDocNumbers(prefix: DocPrefix, numbers: string[], tag: string = docNumberDeviceTag()): void {
  const max = maxDocSeq(prefix, numbers, tag)
  if (max <= 0) return
  const state = readSeq()
  const key = seqKey(prefix, tag)
  if ((Number(state[key]) || 0) >= max) return
  state[key] = max
  try {
    localStorage.setItem(DOC_SEQ_KEY, JSON.stringify(state))
  } catch {
    /* storage unavailable — the listed documents still bound the next number */
  }
}
