/**
 * Gate for pushing local snapshots (collections) to the master.
 *
 * - "boot": the master's DB epoch was not checked yet in this session. On the master PC the API
 *   starts with the app and may not answer for several seconds after a cold boot; changes saved
 *   meanwhile are held (not dropped) and sent once the epoch check opens the gate.
 * - "blocked": restore / legacy import / factory reset / stale epoch. Held changes are discarded:
 *   an old snapshot must never overwrite a restored database.
 * - "open": pushes go out.
 *
 * Pure state + listeners (no I/O). Self-check: `scripts/master-restart-sync-self-check.ts`.
 */

export type SnapshotPushGate = "boot" | "blocked" | "open"
/** `release` = first open after boot: send what was held. `discard` = drop what was held. */
export type SnapshotGateEvent = "release" | "discard"

let gate: SnapshotPushGate = "boot"
const listeners = new Set<(event: SnapshotGateEvent) => void>()

function emit(event: SnapshotGateEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      /* one listener must not stop the others */
    }
  }
}

export function snapshotsMayPush(): boolean {
  return gate === "open"
}

/** Changes saved now may be held and sent when the gate first opens. */
export function snapshotsMayDefer(): boolean {
  return gate === "boot"
}

export function blockSnapshotPush(): void {
  const was = gate
  gate = "blocked"
  if (was !== "blocked") emit("discard")
}

export function openSnapshotPush(): void {
  const was = gate
  gate = "open"
  if (was === "boot") emit("release")
}

export function onSnapshotGate(listener: (event: SnapshotGateEvent) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetSnapshotPushGateForTests(): void {
  gate = "boot"
  listeners.clear()
}
