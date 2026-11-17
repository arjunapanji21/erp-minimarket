import type { GlJournalEntry, GlJournalLine } from "./gl-store.ts"

/**
 * #190: when the local journal cache is trimmed, old posted journals are folded into one
 * synthetic posted journal per month (per-account debit/credit totals) instead of being
 * dropped, so account balances, the trial balance and the statements stay correct.
 * Full months stay exact; the original journals remain on the master.
 */
export const GL_ROLLUP_PREFIX = "gl-rollup-"

export function isRollupJournal(journal: Pick<GlJournalEntry, "id">): boolean {
  return journal.id.startsWith(GL_ROLLUP_PREFIX)
}

const r2 = (value: number) => Math.round(value * 100) / 100

export function foldTrimmedJournals(
  journals: GlJournalEntry[],
  retention: number,
  now = new Date().toISOString(),
): GlJournalEntry[] {
  if (journals.length <= retention) return journals
  const drafts = journals.filter((j) => j.status === "draft")
  const rollups = journals.filter((j) => j.status !== "draft" && isRollupJournal(j))
  const real = journals.filter((j) => j.status !== "draft" && !isRollupJournal(j))
  // Newest-first (upsert prepend): keep the first `budget`, fold the rest. New month rollups
  // also take a slot, so shrink the budget until drafts + kept + rollups fit the retention.
  const rollupMonths = new Set(rollups.map((j) => j.id))
  let budget = Math.max(0, retention - drafts.length - rollups.length)
  for (let guard = 0; guard < 50 && budget > 0; guard += 1) {
    const ids = new Set(rollupMonths)
    for (const journal of real.slice(budget)) ids.add(`${GL_ROLLUP_PREFIX}${journal.date.slice(0, 7)}`)
    const overshoot = drafts.length + budget + ids.size - retention
    if (overshoot <= 0) break
    budget -= overshoot
  }
  budget = Math.max(0, budget)
  const kept = real.slice(0, budget)
  const dropped = real.slice(budget)
  if (dropped.length === 0) return journals

  const byId = new Map(rollups.map((j) => [j.id, j]))
  const droppedByMonth = new Map<string, GlJournalEntry[]>()
  for (const journal of dropped) {
    const month = journal.date.slice(0, 7)
    const list = droppedByMonth.get(month) ?? []
    list.push(journal)
    droppedByMonth.set(month, list)
  }
  for (const [month, list] of droppedByMonth) {
    const id = `${GL_ROLLUP_PREFIX}${month}`
    const existing = byId.get(id)
    const totals = new Map<string, { debit: number; credit: number }>()
    const add = (lines: GlJournalLine[]) => {
      for (const line of lines) {
        const cur = totals.get(line.accountId) ?? { debit: 0, credit: 0 }
        cur.debit = r2(cur.debit + line.debit)
        cur.credit = r2(cur.credit + line.credit)
        totals.set(line.accountId, cur)
      }
    }
    if (existing) add(existing.lines)
    for (const journal of list) add(journal.lines)
    const priorCount = Number(/(\d+) jurnal/.exec(existing?.memo ?? "")?.[1] ?? 0)
    const maxDate = [existing?.date ?? "", ...list.map((j) => j.date)].sort().at(-1) as string
    byId.set(id, {
      id,
      number: `ROLLUP-${month}`,
      date: maxDate,
      memo: `Ringkasan ${priorCount + list.length} jurnal lama ${month} (detail ada di master)`,
      status: "posted",
      lines: [...totals].map(([accountId, t]) => ({ id: `${id}-${accountId}`, accountId, debit: t.debit, credit: t.credit })),
      updatedAt: now,
    })
  }
  return [...drafts, ...kept, ...byId.values()]
}
