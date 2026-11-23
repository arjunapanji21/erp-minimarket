/**
 * Create forms start with empty inputs (placeholders show the implied value),
 * so the user can type immediately instead of deleting a pre-filled "0"/"1".
 * On save, an untouched (blank) field resolves to the value the form used to
 * pre-fill, keeping the saved data identical to the old behaviour.
 */
export function blankAs(raw: string | null | undefined, fallback: string): string {
  const value = String(raw ?? "")
  return value.trim() === "" ? fallback : value
}
