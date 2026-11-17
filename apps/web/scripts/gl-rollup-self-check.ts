// #190: trimming the local journal cache keeps account balances and month totals intact.
// Jalankan: node scripts/gl-rollup-self-check.ts
import assert from "node:assert/strict"
import { foldTrimmedJournals, isRollupJournal } from "../src/lib/gl-rollup.ts"
import type { GlJournalEntry } from "../src/lib/gl-store.ts"

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const RETENTION = 1000
const journals: GlJournalEntry[] = []
// Oldest first, then reverse to the store order (newest first).
for (let i = 0; i < 1500; i += 1) {
  const day = 1 + (i % 60)
  const date = day <= 30 ? `2026-09-${String(day).padStart(2, "0")}` : `2026-10-${String(day - 30).padStart(2, "0")}`
  const amount = 1000 + (i % 7) * 100
  journals.push({
    id: `j${i}`, number: `JE-${1000 + i}`, date, status: "posted", updatedAt: "x",
    lines: [
      { id: `l${i}a`, accountId: "cash", debit: amount, credit: 0 },
      { id: `l${i}b`, accountId: "sales", debit: 0, credit: amount },
    ],
  })
}
journals.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) // newest first
journals.push({ id: "draft1", number: "JE-DRAFT", date: "2026-01-01", status: "draft", updatedAt: "x", lines: [] })

const net = (list: GlJournalEntry[], account: string, from = "", to = "9999") =>
  list.filter((j) => j.status === "posted" && j.date >= from && j.date <= to)
    .reduce((s, j) => s + j.lines.filter((l) => l.accountId === account).reduce((t, l) => t + l.debit - l.credit, 0), 0)

const trimmed = foldTrimmedJournals(journals, RETENTION)
ok(trimmed.length <= RETENTION, `retention respected (${trimmed.length})`)
ok(trimmed.length < journals.length, "something was folded")
ok(trimmed.some((j) => j.id === "draft1"), "drafts are always kept")
ok(trimmed.some(isRollupJournal), "rollup journals exist")
ok(net(trimmed, "cash") === net(journals, "cash"), "cash balance unchanged by trimming")
ok(net(trimmed, "sales") === net(journals, "sales"), "sales balance unchanged by trimming")
const totalDebit = trimmed.filter((j) => j.status === "posted").reduce((s, j) => s + j.lines.reduce((t, l) => t + l.debit, 0), 0)
const totalCredit = trimmed.filter((j) => j.status === "posted").reduce((s, j) => s + j.lines.reduce((t, l) => t + l.credit, 0), 0)
ok(totalDebit === totalCredit, "trial balance stays balanced")
ok(net(trimmed, "sales", "2026-10-01", "2026-10-31") === net(journals, "sales", "2026-10-01", "2026-10-31"), "latest full month totals exact")

// Second trim after more journals arrive: still exact, rollups merged (not duplicated).
const more: GlJournalEntry[] = Array.from({ length: 300 }, (_, i) => ({
  id: `m${i}`, number: `JE-${5000 + i}`, date: "2026-10-30", status: "posted" as const, updatedAt: "x",
  lines: [{ id: `m${i}a`, accountId: "cash", debit: 500, credit: 0 }, { id: `m${i}b`, accountId: "sales", debit: 0, credit: 500 }],
}))
const all2 = [...more, ...trimmed]
const trimmed2 = foldTrimmedJournals(all2, RETENTION)
ok(trimmed2.length <= RETENTION, "second trim respects retention")
ok(net(trimmed2, "cash") === net(journals, "cash") + 300 * 500, "balance exact after second trim")
const ids = trimmed2.filter(isRollupJournal).map((j) => j.id)
ok(new Set(ids).size === ids.length, "one rollup per month")

ok(foldTrimmedJournals(journals.slice(0, 10), RETENTION).length === 10, "below retention: untouched")
console.log(`gl-rollup-self-check: ${n} checks passed`)
