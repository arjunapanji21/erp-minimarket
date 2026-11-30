// Self-check: shared table sorts the FULL list before paging (B2) and the column chooser never
// shows raw technical keys (B1). Jalankan: node scripts/table-sort-labels-self-check.ts
import assert from "node:assert/strict"
import { columnLabelFromId, limitSortableColumns, pageSlice, sortingToParam, sortTableRows } from "../src/lib/table-page.ts"

let n = 0
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("  ✓", name) }

type Row = { id: string; name: string; total: number | null; nested: { qty: number } }
const rows: Row[] = Array.from({ length: 30 }, (_, i) => ({
  id: `r${i}`,
  name: `Item ${String.fromCharCode(97 + ((i * 7) % 26))}`,
  total: i === 5 ? null : (i * 37) % 100,
  nested: { qty: 30 - i },
}))
const columns = [
  { accessorKey: "name" },
  { accessorKey: "total" },
  { id: "qty", accessorFn: (r: Row) => r.nested.qty },
] as const

ok("sort desc then page 1 holds the global maximum, not a page-local one", () => {
  const sorted = sortTableRows(rows, [{ id: "total", desc: true }], columns as never)
  const firstPage = pageSlice(sorted, { pageIndex: 0, pageSize: 10 })
  const globalMax = Math.max(...rows.map((r) => r.total ?? -Infinity))
  assert.equal(firstPage[0]!.total, globalMax)
  // Old behaviour sorted only the already-sliced page: its max would be page-local.
  const pageLocal = [...pageSlice(rows, { pageIndex: 0, pageSize: 10 })].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))
  assert.notDeepEqual(firstPage.map((r) => r.id), pageLocal.map((r) => r.id))
})

ok("accessorFn columns sort across all rows", () => {
  const sorted = sortTableRows(rows, [{ id: "qty", desc: false }], columns as never)
  assert.equal(sorted[0]!.nested.qty, 1)
  assert.equal(sorted.at(-1)!.nested.qty, 30)
})

ok("empty values sort last in both directions", () => {
  for (const desc of [false, true]) {
    const sorted = sortTableRows(rows, [{ id: "total", desc }], columns as never)
    assert.equal(sorted.at(-1)!.total, null)
  }
})

ok("string sort is natural (Item 2 < Item 10)", () => {
  const data = [{ id: "a", name: "Item 10" }, { id: "b", name: "Item 2" }]
  const sorted = sortTableRows(data, [{ id: "name", desc: false }], [{ accessorKey: "name" }])
  assert.deepEqual(sorted.map((r) => r.id), ["b", "a"])
})

ok("no sorting keeps the original order and identity", () => {
  assert.equal(sortTableRows(rows, [], columns as never), rows)
})

ok("runningBalance → Saldo berjalan", () => assert.equal(columnLabelFromId("runningBalance"), "Saldo berjalan"))
ok("unknown camelCase/snake keys are spaced, never raw", () => {
  for (const key of ["someTechnicalKey", "another_field_name", "XMLValue", "qtyOnHand"]) {
    const label = columnLabelFromId(key)
    assert.notEqual(label, key)
    assert.ok(!/[a-z][A-Z]/.test(label), `camelCase leaked: ${label}`)
    assert.ok(!label.includes("_"), `snake_case leaked: ${label}`)
  }
})
ok("single known word is translated", () => assert.equal(columnLabelFromId("unit"), "Satuan"))

ok("server-paged: only master-sortable columns stay sortable", () => {
  const allowed = { name: "name", quantity: "quantity" }
  const cols = limitSortableColumns([{ accessorKey: "name" }, { accessorKey: "showOnPublic" }, { id: "quantity" }], allowed)
  assert.equal(cols[0].enableSorting, undefined)
  assert.equal(cols[1].enableSorting, false)
  assert.equal(cols[2].enableSorting, undefined)
})
ok("server-paged: sort param", () => {
  const allowed = { name: "name", qty: "quantity" }
  assert.equal(sortingToParam([], allowed), undefined)
  assert.equal(sortingToParam([{ id: "name", desc: false }], allowed), "name")
  assert.equal(sortingToParam([{ id: "qty", desc: true }], allowed), "quantity:desc")
  assert.equal(sortingToParam([{ id: "toString", desc: true }], allowed), undefined)
  assert.equal(sortingToParam([{ id: "showOnPublic", desc: true }], allowed), undefined)
})

console.log(`table-sort-labels self-check: ${n} ok`)
