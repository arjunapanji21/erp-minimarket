"use client"

import * as React from "react"
import { useNavigate } from "react-router-dom"
import { appNavigate } from "@/lib/app-navigate"
import { useTheme } from "@/providers/theme-provider"
import { translateKnownLabel, useLanguage, useTx } from "@/lib/i18n"
import {
  FolderIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
} from "lucide-react"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@starter/ui/command"
import { useEnabledErpModules } from "@/hooks/use-enabled-erp-modules"
import { flattenErpNavItems } from "@/lib/erp-modules"
import { getSearchableNavItems, type NavItem } from "@/lib/navigation"
import { loadProjects } from "@/lib/projects"

type SmartSearchContextValue = {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
}

const SmartSearchContext = React.createContext<SmartSearchContextValue | null>(
  null,
)

const RECENT_KEY = "starter.search-recent"

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as string[]
    return Array.isArray(parsed) ? parsed.slice(0, 5) : []
  } catch {
    return []
  }
}

function pushRecent(path: string) {
  const next = [path, ...loadRecent().filter((p) => p !== path)].slice(0, 5)
  localStorage.setItem(RECENT_KEY, JSON.stringify(next))
}

export function useSmartSearch() {
  const context = React.useContext(SmartSearchContext)
  if (!context) {
    throw new Error("useSmartSearch must be used within SmartSearchProvider")
  }
  return context
}

export function SmartSearchProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)

  const toggle = React.useCallback(() => {
    setOpen((value) => !value)
  }, [])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const value = React.useMemo(
    () => ({ open, setOpen, toggle }),
    [open, toggle],
  )

  return (
    <SmartSearchContext.Provider value={value}>
      {children}
      <SmartSearchDialog />
    </SmartSearchContext.Provider>
  )
}

function SmartSearchDialog() {
  const tx = useTx()
  const { lang } = useLanguage()
  const { open, setOpen } = useSmartSearch()
  const navigate = useNavigate()
  const { resolvedTheme, setTheme } = useTheme()
  const enabledModules = useEnabledErpModules()
  const [recent, setRecent] = React.useState<string[]>([])
  const [projects, setProjects] = React.useState(() => [] as ReturnType<typeof loadProjects>)

  React.useEffect(() => {
    if (open) {
      setRecent(loadRecent())
      setProjects(loadProjects())
    }
  }, [open])

  const iconByPath = React.useMemo(() => {
    const map = new Map<string, React.ReactNode>()
    for (const { item } of flattenErpNavItems(false)) {
      if (!map.has(item.url)) {
        const Icon = item.icon
        map.set(item.url, <Icon />)
      }
    }
    return map
  }, [])

  const [accessTick, setAccessTick] = React.useState(0)
  React.useEffect(() => {
    const bump = () => setAccessTick((n) => n + 1)
    window.addEventListener("starter:session", bump)
    window.addEventListener("starter:roles-changed", bump)
    return () => {
      window.removeEventListener("starter:session", bump)
      window.removeEventListener("starter:roles-changed", bump)
    }
  }, [])

  const pages = React.useMemo(
    () => getSearchableNavItems(true),
    // Recompute when module toggles or RBAC session/roles change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabledModules, accessTick],
  )

  const recentPages = React.useMemo(
    () =>
      recent
        .map((path) => pages.find((item) => item.path === path))
        .filter(Boolean) as NavItem[],
    [recent, pages],
  )

  function goTo(path: string) {
    pushRecent(path)
    setOpen(false)
    appNavigate(navigate, path)
  }

  const isDark = resolvedTheme === "dark"
  const showProjects = false

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={tx("Smart Search", "Pencarian Cerdas")}
      description={tx("Jump to pages or run quick actions", "Loncat ke halaman atau jalankan aksi cepat")}
    >
      <CommandInput placeholder={tx("Search pages and actions…", "Cari halaman dan aksi…")} />
      <CommandList>
        <CommandEmpty>{tx("No results found.", "Tidak ada hasil.")}</CommandEmpty>

        {recentPages.length > 0 ? (
          <CommandGroup heading={tx("Recent", "Terakhir Dibuka")}>
            {recentPages.map((item) => (
              <CommandItem
                key={`recent-${item.path}`}
                value={`${item.title} ${item.breadcrumbs.join(" ")} recent`}
                onSelect={() => goTo(item.path)}
              >
                {iconByPath.get(item.path) ?? <SearchIcon />}
                <span>{translateKnownLabel(item.title, lang)}</span>
                <CommandShortcut>{tx("Recent", "Terakhir")}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        <CommandGroup heading={tx("Pages", "Halaman")}>
          {pages.map((item) => (
            <CommandItem
              key={item.path}
              value={`${item.title} ${item.breadcrumbs.join(" ")} ${item.section ?? ""}`}
              onSelect={() => goTo(item.path)}
            >
              {iconByPath.get(item.path) ?? <SearchIcon />}
              <span>{translateKnownLabel(item.title, lang)}</span>
              <CommandShortcut>
                {item.moduleId
                  ? item.breadcrumbs[0] ?? "ERP"
                  : item.section === "secondary"
                    ? "Aplikasi"
                    : "ERP"}
              </CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        {showProjects && projects.length > 0 ? (
          <CommandGroup heading={tx("Projects", "Proyek")}>
            {projects.map((project) => (
              <CommandItem
                key={project.id}
                value={`${project.name} ${project.owner} project`}
                onSelect={() => goTo(`/projects/${project.id}`)}
              >
                <FolderIcon />
                <span>{project.name}</span>
                <CommandShortcut>{project.progress}%</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        <CommandSeparator />

        <CommandGroup heading={tx("Actions", "Aksi")}>
          <CommandItem
            value="toggle theme dark light mode"
            onSelect={() => {
              setTheme(isDark ? "light" : "dark")
              setOpen(false)
            }}
          >
            {isDark ? <SunIcon /> : <MoonIcon />}
            <span>{tx("Switch to", "Ganti ke mode")} {isDark ? tx("light", "terang") : tx("dark", "gelap")}</span>
            <CommandShortcut>Tema</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
