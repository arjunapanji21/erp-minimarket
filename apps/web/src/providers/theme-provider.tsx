import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react"

type ResolvedTheme = "light" | "dark"

type ThemeContextValue = {
  themes: string[]
  setTheme: Dispatch<SetStateAction<string>>
  theme?: string
  resolvedTheme?: string
  systemTheme?: ResolvedTheme
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined)

const MEDIA = "(prefers-color-scheme: dark)"
const DEFAULT_THEMES = ["light", "dark"]

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia(MEDIA).matches ? "dark" : "light"
}

function readStoredTheme(storageKey: string, fallback: string): string {
  try {
    return localStorage.getItem(storageKey) || fallback
  } catch {
    return fallback
  }
}

function applyClassTheme(resolved: ResolvedTheme, themeNames: string[]) {
  const root = document.documentElement
  root.classList.remove(...themeNames)
  root.classList.add(resolved)
}

type ThemeProviderProps = {
  children: ReactNode
  /** HTML class strategy; only `"class"` is used by this app. */
  attribute?: "class" | `data-${string}` | Array<"class" | `data-${string}`>
  defaultTheme?: string
  enableSystem?: boolean
  enableColorScheme?: boolean
  storageKey?: string
  themes?: string[]
}

/**
 * Client theme provider for the Vite SPA.
 *
 * Anti-FOUC lives in `public/theme-color-boot.js` (loaded from `index.html`).
 * Unlike `next-themes`, this does not render a React `<script>` (React 19 warns
 * and never executes scripts created via `createElement` on the client).
 */
export function ThemeProvider({
  children,
  attribute = "class",
  defaultTheme = "system",
  enableSystem = true,
  enableColorScheme = true,
  storageKey = "theme",
  themes = DEFAULT_THEMES,
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState(() =>
    typeof window === "undefined"
      ? defaultTheme
      : readStoredTheme(storageKey, defaultTheme),
  )
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme | undefined>(
    () => (typeof window === "undefined" ? undefined : getSystemTheme()),
  )

  const resolvedTheme =
    theme === "system" && enableSystem ? systemTheme : theme

  useEffect(() => {
    const media = window.matchMedia(MEDIA)
    const onChange = () => setSystemTheme(getSystemTheme())
    onChange()
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return
      setThemeState(event.newValue || defaultTheme)
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [defaultTheme, storageKey])

  useEffect(() => {
    if (!resolvedTheme || resolvedTheme === "system") return
    const attrs = Array.isArray(attribute) ? attribute : [attribute]
    for (const attr of attrs) {
      if (attr === "class") {
        applyClassTheme(resolvedTheme as ResolvedTheme, themes)
      } else {
        document.documentElement.setAttribute(attr, resolvedTheme)
      }
    }
    if (
      enableColorScheme &&
      (resolvedTheme === "light" || resolvedTheme === "dark")
    ) {
      document.documentElement.style.colorScheme = resolvedTheme
    }
  }, [attribute, enableColorScheme, resolvedTheme, themes])

  const setTheme = useCallback<Dispatch<SetStateAction<string>>>(
    (next) => {
      setThemeState((prev) => {
        const value = typeof next === "function" ? next(prev) : next
        try {
          localStorage.setItem(storageKey, value)
        } catch {
          /* ignore quota / private mode */
        }
        return value
      })
    },
    [storageKey],
  )

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      resolvedTheme,
      themes: enableSystem ? [...themes, "system"] : themes,
      systemTheme: enableSystem ? systemTheme : undefined,
    }),
    [enableSystem, resolvedTheme, setTheme, systemTheme, theme, themes],
  )

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  return (
    useContext(ThemeContext) ?? {
      setTheme: () => {},
      themes: [],
    }
  )
}
