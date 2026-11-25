/**
 * Pure helper that decides what a list/panel should render while data loads.
 * Rules:
 * - Error with nothing to show → "error" (message + retry).
 * - Still loading with nothing to show → "loading" (skeleton, never an empty state).
 * - Loading again while rows are already visible → "loaded" (keep rows, no flash).
 * - Never requested yet → "idle".
 * - Settled with zero rows → "empty" (real empty state with an action).
 */
export type LoadState = "idle" | "loading" | "empty" | "error" | "loaded"

export type LoadStateInput = {
  loading: boolean
  /** Number of rows currently available to render. */
  count: number
  /** Truthy when the last request failed. */
  error?: unknown
  /** False until the first request has been started (default true). */
  started?: boolean
}

export function resolveLoadState({
  loading,
  count,
  error,
  started = true,
}: LoadStateInput): LoadState {
  const hasRows = count > 0
  if (hasRows) return "loaded"
  if (loading) return "loading"
  if (error) return "error"
  if (!started) return "idle"
  return "empty"
}

/** True when the UI should show a skeleton instead of content or an empty state. */
export function showsSkeleton(state: LoadState): boolean {
  return state === "loading" || state === "idle"
}
