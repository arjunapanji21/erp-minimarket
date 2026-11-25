/** Skeleton loading: status muat daftar. Jalankan: node scripts/load-state-self-check.ts */
import assert from "node:assert/strict"
import { resolveLoadState, showsSkeleton } from "../src/lib/load-state.ts"

assert.equal(resolveLoadState({ loading: false, count: 0, started: false }), "idle")
assert.equal(resolveLoadState({ loading: true, count: 0 }), "loading")
assert.equal(resolveLoadState({ loading: false, count: 0 }), "empty")
assert.equal(resolveLoadState({ loading: false, count: 0, error: new Error("x") }), "error")
assert.equal(resolveLoadState({ loading: false, count: 3 }), "loaded")
// Refetch while rows are visible keeps the rows (no skeleton/empty flash).
assert.equal(resolveLoadState({ loading: true, count: 3 }), "loaded")
// Stale rows stay visible even when a refetch failed.
assert.equal(resolveLoadState({ loading: false, count: 3, error: true }), "loaded")
// A retry in flight shows the skeleton, not the old error.
assert.equal(resolveLoadState({ loading: true, count: 0, error: true }), "loading")

assert.equal(showsSkeleton("loading"), true)
assert.equal(showsSkeleton("idle"), true)
assert.equal(showsSkeleton("empty"), false)
assert.equal(showsSkeleton("error"), false)
assert.equal(showsSkeleton("loaded"), false)
console.log("load-state: ok")
