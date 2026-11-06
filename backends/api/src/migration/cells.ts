export function num(value: string | null | undefined): number {
  if (value == null) return 0;
  const n = Number(String(value).trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export function text(value: string | null | undefined): string {
  return String(value ?? "").replace(/\0/g, "").trim();
}

export function normDate(value: string | null | undefined): string {
  const s = text(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
  return s.slice(0, 10) || "1970-01-01";
}

export function truthy(value: string | null | undefined): boolean {
  const s = text(value).toLowerCase();
  return s === "t" || s === "true" || s === "1" || s === "y" || s === "yes";
}

export function cell(values: Array<string | null>, index: number): string | null {
  if (index < 0 || index >= values.length) return null;
  return values[index] ?? null;
}

export function byName(columns: string[], values: Array<string | null>, name: string): string | null {
  const i = columns.indexOf(name);
  return i < 0 ? null : (values[i] ?? null);
}

export function pushBarcode(list: string[], raw: string | null | undefined): void {
  const code = text(raw);
  if (!code) return;
  if (!list.some((b) => b.toUpperCase() === code.toUpperCase())) list.push(code);
}
