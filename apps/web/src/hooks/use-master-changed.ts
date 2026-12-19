import { useEffect, useState } from "react"
import { MASTER_CHANGED_EVENT } from "@/lib/change-probe"

/** Quiet bursts (sale + hydrate + cash entry) collapse into one reload. */
const DEBOUNCE_MS = 800

/**
 * Counter that goes up when the change probe sees the master changed.
 * Pages that read master APIs directly put it in their effect deps to reload.
 */
export function useMasterChangedTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const onChanged = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        setTick((n) => n + 1)
      }, DEBOUNCE_MS)
    }
    window.addEventListener(MASTER_CHANGED_EVENT, onChanged)
    return () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener(MASTER_CHANGED_EVENT, onChanged)
    }
  }, [])
  return tick
}
