/**
 * Indikator proses berat non-blocking (impor migrasi, sync katalog besar, hydrate).
 * Toast + banner agar user tahu aplikasi masih bekerja — jangan force-quit.
 */
import { toast } from "sonner"

export const HEAVY_WORK_EVENT = "starter:heavy-work"
export const HEAVY_WORK_TOAST_ID = "starter-heavy-work"

export type HeavyWorkState = {
  id: string
  title: string
  detail: string
  /** 0–100, atau null bila tak tentu */
  percent: number | null
  startedAt: number
}

type Listener = (state: HeavyWorkState | null) => void

const listeners = new Set<Listener>()
let current: HeavyWorkState | null = null
const stack: HeavyWorkState[] = []

function publish(state: HeavyWorkState | null): void {
  current = state
  for (const fn of listeners) {
    try {
      fn(state)
    } catch {
      /* ignore */
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(HEAVY_WORK_EVENT, { detail: state }))
    } catch {
      /* ignore */
    }
  }
}

function syncToast(state: HeavyWorkState | null): void {
  if (!state) {
    toast.dismiss(HEAVY_WORK_TOAST_ID)
    return
  }
  const pct =
    state.percent == null || !Number.isFinite(state.percent)
      ? ""
      : ` · ${Math.max(0, Math.min(100, Math.round(state.percent)))}%`
  toast.loading(`${state.title}${pct}`, {
    id: HEAVY_WORK_TOAST_ID,
    description: state.detail || "Jangan tutup aplikasi — proses masih berjalan.",
    duration: Infinity,
  })
}

export function getHeavyWork(): HeavyWorkState | null {
  return current
}

export function subscribeHeavyWork(listener: Listener): () => void {
  listeners.add(listener)
  listener(current)
  return () => listeners.delete(listener)
}

export function startHeavyWork(input: {
  id?: string
  title: string
  detail?: string
  percent?: number | null
}): string {
  const id = input.id ?? `hw_${Date.now().toString(36)}`
  const state: HeavyWorkState = {
    id,
    title: input.title,
    detail: input.detail ?? "Jangan tutup aplikasi — proses masih berjalan.",
    percent: input.percent ?? null,
    startedAt: Date.now(),
  }
  stack.push(state)
  publish(state)
  syncToast(state)
  return id
}

export function updateHeavyWork(
  id: string,
  patch: { title?: string; detail?: string; percent?: number | null },
): void {
  const idx = stack.findIndex((s) => s.id === id)
  if (idx < 0) return
  const next = { ...stack[idx], ...patch }
  stack[idx] = next
  // Tampilkan yang paling dalam (terakhir).
  const top = stack[stack.length - 1]
  publish(top)
  syncToast(top)
}

export function endHeavyWork(
  id: string,
  outcome?: { ok?: boolean; title?: string; detail?: string },
): void {
  const idx = stack.findIndex((s) => s.id === id)
  if (idx >= 0) stack.splice(idx, 1)
  const top = stack[stack.length - 1] ?? null
  publish(top)
  if (top) {
    syncToast(top)
    return
  }
  toast.dismiss(HEAVY_WORK_TOAST_ID)
  if (outcome?.title) {
    if (outcome.ok === false) {
      toast.error(outcome.title, { description: outcome.detail, duration: 8_000 })
    } else {
      toast.success(outcome.title, { description: outcome.detail, duration: 6_000 })
    }
  }
}

/** Jalankan tugas berat dengan toast/banner otomatis. */
export async function withHeavyWork<T>(
  title: string,
  run: (update: (patch: { title?: string; detail?: string; percent?: number | null }) => void) => Promise<T>,
  opts?: { successTitle?: string; failureTitle?: string },
): Promise<T> {
  const id = startHeavyWork({ title })
  try {
    const result = await run((patch) => updateHeavyWork(id, patch))
    endHeavyWork(id, {
      ok: true,
      title: opts?.successTitle ?? `${title} selesai`,
    })
    return result
  } catch (error) {
    endHeavyWork(id, {
      ok: false,
      title: opts?.failureTitle ?? `${title} gagal`,
      detail: error instanceof Error ? error.message : String(error),
    })
    throw error
  }
}

/** Lepas giliran main thread agar React bisa paint / terima input. */
export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve()
      return
    }
    // Prefer idle callback agar paint/input didahulukan saat antrian sync panjang.
    const ric = (
      window as Window & {
        requestIdleCallback?: (
          cb: () => void,
          opts?: { timeout: number },
        ) => number
      }
    ).requestIdleCallback
    if (typeof ric === "function") {
      ric(() => resolve(), { timeout: 32 })
      return
    }
    window.setTimeout(resolve, 0)
  })
}

/** Yield tiap `every` item dalam loop panjang. */
export async function yieldEvery(index: number, every = 50): Promise<void> {
  if (index > 0 && index % every === 0) await yieldToUi()
}

type BgTask = { id: string; run: () => Promise<void> }
const bgQueue: BgTask[] = []
let bgPumping = false

/**
 * Antre tugas berat di background (coalesce by id).
 * Dipakai outbox flush, hydrate penjualan, live-refresh — UI tetap responsif.
 */
export function scheduleBackgroundTask(
  id: string,
  run: () => Promise<void>,
  opts?: { coalesce?: boolean },
): void {
  const coalesce = opts?.coalesce !== false
  if (coalesce) {
    const idx = bgQueue.findIndex((t) => t.id === id)
    if (idx >= 0) bgQueue.splice(idx, 1)
  }
  bgQueue.push({ id, run })
  void pumpBackgroundTasks()
}

async function pumpBackgroundTasks(): Promise<void> {
  if (bgPumping) return
  bgPumping = true
  try {
    while (bgQueue.length > 0) {
      const task = bgQueue.shift()
      if (!task) break
      try {
        await task.run()
      } catch (error) {
        console.warn(`[background-task] ${task.id}`, error)
      }
      await yieldToUi()
    }
  } finally {
    bgPumping = false
  }
}

let unloadHooked = false

/** Cegah tutup jendela saat proses berat (browser/WebView akan konfirmasi). */
export function ensureHeavyWorkUnloadGuard(): void {
  if (unloadHooked || typeof window === "undefined") return
  unloadHooked = true
  window.addEventListener("beforeunload", (event) => {
    if (!current) return
    event.preventDefault()
    event.returnValue = "Proses data masih berjalan. Tutup sekarang bisa merusak data."
  })
}
