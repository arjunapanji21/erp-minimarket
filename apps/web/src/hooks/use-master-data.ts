import { useCallback, useEffect, useRef, useState } from "react"
import { LAN_RECONNECTED_EVENT, LAN_STATUS_EVENT } from "@/lib/lan-status"
import { MASTER_CHANGED_EVENT } from "@/lib/change-probe"
import { classifyMasterError, type MasterReadStatus } from "@/lib/master-read"

export type MasterData<T> = {
  data: T | null
  status: MasterReadStatus
  /** Muat ulang sekarang (tombol "Coba lagi"). */
  reload: () => void
}

/**
 * Baca data langsung dari master, tanpa cache. Dimuat ulang saat master berubah atau tersambung kembali;
 * dikosongkan saat koneksi ke master putus. Menimpa hanya bila permintaan terbaru yang selesai.
 */
export function useMasterData<T>(fetcher: () => Promise<T>, deps: ReadonlyArray<unknown>): MasterData<T> {
  const [state, setState] = useState<{ data: T | null; status: MasterReadStatus }>({ data: null, status: "loading" })
  const [token, setToken] = useState(0)
  const seq = useRef(0)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const reload = useCallback(() => setToken((n) => n + 1), [])

  useEffect(() => {
    const onReconnect = () => setToken((n) => n + 1)
    const onChanged = () => setToken((n) => n + 1)
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<{ status?: string }>).detail?.status
      if (status === "offline") {
        seq.current += 1
        setState({ data: null, status: "offline" })
      }
    }
    window.addEventListener(LAN_RECONNECTED_EVENT, onReconnect)
    window.addEventListener(MASTER_CHANGED_EVENT, onChanged)
    window.addEventListener(LAN_STATUS_EVENT, onStatus)
    return () => {
      window.removeEventListener(LAN_RECONNECTED_EVENT, onReconnect)
      window.removeEventListener(MASTER_CHANGED_EVENT, onChanged)
      window.removeEventListener(LAN_STATUS_EVENT, onStatus)
    }
  }, [])

  useEffect(() => {
    const mine = ++seq.current
    // Muat ulang dengan data lama tetap tampil (tanpa kedip); status "loading" hanya bila belum ada data.
    setState((prev) => (prev.data === null ? { data: null, status: "loading" } : prev))
    fetcherRef.current().then(
      (data) => {
        if (seq.current === mine) setState({ data, status: "ready" })
      },
      (error: unknown) => {
        if (seq.current === mine) setState({ data: null, status: classifyMasterError(error) })
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, ...deps])

  return { data: state.data, status: state.status, reload }
}
