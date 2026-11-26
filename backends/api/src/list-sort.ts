/**
 * Server-side sort for paged lists (Master Item `/pos/catalog/page`, `/pos/valuation/report`):
 * the whole filtered list is sorted BEFORE the page is cut, so a sorted column is never page-local.
 *
 * Query parameter `sort=<field>` or `sort=<field>:desc`; only whitelisted fields are accepted (an
 * unknown field is ignored, keeping the default order). The applied sort is echoed in the response
 * (`sort`) so a client can tell a master that supports it from an older one that ignores it.
 */

export type ListSort = { field: string; desc: boolean };

export function parseListSort(raw: unknown, allowed: readonly string[]): ListSort | null {
  if (typeof raw !== "string") return null;
  const [field = "", dir = ""] = raw.trim().split(":");
  if (!allowed.includes(field)) return null;
  return { field, desc: dir.toLowerCase() === "desc" };
}

export function formatListSort(sort: ListSort | null): string | null {
  return sort ? `${sort.field}:${sort.desc ? "desc" : "asc"}` : null;
}

const collator = new Intl.Collator("id", { sensitivity: "base", numeric: true });

function compareValues(a: unknown, b: unknown): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * Stable sort (ties keep the incoming default order). Empty values always go last, in both
 * directions, so "no category" rows never bury the data.
 */
export function sortRows<T>(rows: T[], sort: ListSort | null, value: (row: T, field: string) => unknown): T[] {
  if (!sort) return rows;
  const dir = sort.desc ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, key: value(row, sort.field) }))
    .sort((x, y) => {
      const xEmpty = x.key === null || x.key === undefined || x.key === "";
      const yEmpty = y.key === null || y.key === undefined || y.key === "";
      if (xEmpty !== yEmpty) return xEmpty ? 1 : -1;
      return dir * compareValues(x.key, y.key) || x.index - y.index;
    })
    .map((x) => x.row);
}
