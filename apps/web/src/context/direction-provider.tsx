import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { Direction as DirectionPrimitive } from "radix-ui"

export type Direction = "ltr" | "rtl"

const DEFAULT_DIRECTION: Direction = "ltr"
const DIRECTION_KEY = "starter.dir"

type DirectionContextValue = {
  defaultDir: Direction
  dir: Direction
  setDir: (dir: Direction) => void
  resetDir: () => void
}

const DirectionContext = createContext<DirectionContextValue | null>(null)

function readDirection(): Direction {
  try {
    const value = localStorage.getItem(DIRECTION_KEY)
    return value === "rtl" ? "rtl" : DEFAULT_DIRECTION
  } catch {
    return DEFAULT_DIRECTION
  }
}

export function DirectionProvider({ children }: { children: ReactNode }) {
  const [dir, setDirState] = useState<Direction>(() => readDirection())

  useEffect(() => {
    document.documentElement.setAttribute("dir", dir)
  }, [dir])

  const setDir = useCallback((next: Direction) => {
    setDirState(next)
    localStorage.setItem(DIRECTION_KEY, next)
  }, [])

  const resetDir = useCallback(() => {
    setDirState(DEFAULT_DIRECTION)
    localStorage.removeItem(DIRECTION_KEY)
  }, [])

  const value = useMemo(
    () => ({
      defaultDir: DEFAULT_DIRECTION,
      dir,
      setDir,
      resetDir,
    }),
    [dir, resetDir, setDir],
  )

  return (
    <DirectionContext.Provider value={value}>
      <DirectionPrimitive.Provider dir={dir}>{children}</DirectionPrimitive.Provider>
    </DirectionContext.Provider>
  )
}

export function useDirection() {
  const context = useContext(DirectionContext)
  if (!context) {
    throw new Error("useDirection must be used within a DirectionProvider")
  }
  return context
}
