/**
 * Sending planned sync ops to the master in batches (pure; transport injected).
 *
 * A row the master refuses must not hold back the others:
 * - per-row failures in a batch response: accepted rows are kept, refused rows are reported;
 * - a batch refused as a whole (HTTP 403) is split while it holds new rows (creates), so one
 *   refused edit/delete/replay does not keep new items off the master;
 * - 413 is split as before; network / epoch errors abort (later batches would fail too).
 * Self-check: `scripts/collection-batch-send-self-check.ts`.
 */

export type SyncOpFailure = { id: string; error: string }

export type BatchResponse = { results: Array<{ ok: boolean; error?: string }> }

export type BatchSendDeps<Op> = {
  /** POST one batch. `null` = master without a batch endpoint. Throws on HTTP errors. */
  send: (batch: Op[]) => Promise<BatchResponse | null>
  /** One-by-one fallback (old master, or a single op still too large). Throws on the first error. */
  sendSequential: (batch: Op[]) => Promise<void>
  /** The master accepted this op. */
  onAccepted: (op: Op) => void
  idOf: (op: Op) => string
  isCreate: (op: Op) => boolean
  isTooLarge: (error: unknown) => boolean
  isForbidden: (error: unknown) => boolean
  /** Refusal that applies to every row of this login: splitting cannot help. */
  isLoginWide: (message: string) => boolean
  afterBatch?: (sent: number) => Promise<void> | void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "")
}

export async function sendOpsInBatches<Op>(batches: Op[][], deps: BatchSendDeps<Op>): Promise<SyncOpFailure[]> {
  const failures: SyncOpFailure[] = []

  const runBatch = async (batch: Op[]): Promise<void> => {
    try {
      const response = await deps.send(batch)
      if (response === null) {
        await deps.sendSequential(batch)
        return
      }
      // Results follow op order (one per op); a missing result counts as accepted (old masters).
      batch.forEach((op, index) => {
        const row = response.results[index]
        if (!row || row.ok) deps.onAccepted(op)
        else failures.push({ id: deps.idOf(op), error: row.error ?? "op gagal" })
      })
    } catch (error) {
      if (deps.isTooLarge(error) && batch.length > 1) {
        const mid = Math.ceil(batch.length / 2)
        await runBatch(batch.slice(0, mid))
        await runBatch(batch.slice(mid))
        return
      }
      if (deps.isTooLarge(error) && batch.length === 1) {
        await deps.sendSequential(batch)
        return
      }
      if (deps.isForbidden(error)) {
        const message = messageOf(error)
        if (batch.length > 1 && batch.some(deps.isCreate) && !deps.isLoginWide(message)) {
          const mid = Math.ceil(batch.length / 2)
          await runBatch(batch.slice(0, mid))
          await runBatch(batch.slice(mid))
          return
        }
        for (const op of batch) failures.push({ id: deps.idOf(op), error: message })
        return
      }
      throw error
    }
  }

  for (const batch of batches) {
    await runBatch(batch)
    await deps.afterBatch?.(batch.length)
  }
  return failures
}
