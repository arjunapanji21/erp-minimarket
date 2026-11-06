/** Identitas nota untuk memutuskan apakah master sudah menyimpan nota yang sama. */
export type NoteSnapshot = {
  id?: unknown;
  saleNo?: unknown;
  registerCode?: unknown;
  total?: unknown;
};

export type IncomingNoteDecision = "keep-existing" | "accept-new" | "accept-renumbered";

function text(value: unknown): string {
  return value == null ? "" : String(value);
}

/**
 * Master menerima nota kasir yang lebih baru.
 * - Id yang sudah ada: baris master dipertahankan (tidak ditimpa), termasuk bila totalnya beda.
 * - Id baru dengan nomor struk yang sudah dipakai: tetap diterima, pemanggil memberi sufiks (B18).
 */
export function decideIncomingNote(
  existingById: NoteSnapshot | null,
  existingBySaleNo: NoteSnapshot | null,
  _incoming: NoteSnapshot,
): IncomingNoteDecision {
  if (existingById && text(existingById.id) !== "") return "keep-existing";
  if (existingBySaleNo && text(existingBySaleNo.id) !== "") return "accept-renumbered";
  return "accept-new";
}
