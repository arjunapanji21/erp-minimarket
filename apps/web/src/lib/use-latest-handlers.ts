import { useLayoutEffect, useRef, useState } from "react"

type AnyHandler = (...args: never[]) => unknown

/**
 * Handler stabil untuk kolom tabel yang di-memo: identitas objek tetap, tetapi
 * setiap panggilan memakai versi handler terbaru (tanpa closure basi yang bisa
 * menimpa store dengan data lama). Pakai: `const actions = useLatestHandlers({ onDelete })`
 * lalu `actions.onDelete(id)` di dalam useMemo, dengan `actions` di deps.
 */
export function useLatestHandlers<T extends Record<string, AnyHandler>>(handlers: T): T {
  const ref = useRef(handlers)
  useLayoutEffect(() => {
    ref.current = handlers
  })
  const [stable] = useState(
    () =>
      new Proxy({} as T, {
        get: (_target, key) =>
          (...args: unknown[]) =>
            (ref.current[key as keyof T] as unknown as (...a: unknown[]) => unknown)(...args),
      }),
  )
  return stable
}
