import * as React from "react"
import { entrance, SHELL_ENTRANCE_KEY } from "@/lib/page-motion"

type ShellEntranceContextValue = {
  /** True while the shell wrapper entrance should run. */
  isEntering: boolean
  markReady: () => void
  contentDelay: number
}

const ShellEntranceContext = React.createContext<ShellEntranceContextValue>({
  isEntering: false,
  markReady: () => {},
  contentDelay: 0,
})

function hasPlayedEntrance() {
  try {
    return sessionStorage.getItem(SHELL_ENTRANCE_KEY) === "1"
  } catch {
    return false
  }
}

export function ShellEntranceProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [isEntering, setIsEntering] = React.useState(() => !hasPlayedEntrance())

  const markReady = React.useCallback(() => {
    try {
      sessionStorage.setItem(SHELL_ENTRANCE_KEY, "1")
    } catch {
      // ignore quota / private mode
    }
    setIsEntering(false)
  }, [])

  const value = React.useMemo(
    () => ({
      isEntering,
      markReady,
      contentDelay: isEntering ? entrance.contentDelay : 0,
    }),
    [isEntering, markReady],
  )

  return (
    <ShellEntranceContext.Provider value={value}>
      {children}
    </ShellEntranceContext.Provider>
  )
}

export function useShellEntrance() {
  return React.useContext(ShellEntranceContext)
}
