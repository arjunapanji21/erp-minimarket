export type ThemeMode = 'light' | 'dark'

export type ThemeColor = {
  id: string
  label: string
  group: 'solid' | 'combo'
  /** Vibrant accent (buttons, charts, focus) — hex only */
  primary: string
  primaryForeground: string
  /** Light-mode root chrome */
  root: string
  /** Dark-mode root chrome */
  rootDark: string
  /** Chart secondary series */
  chart2Light: string
  chart2Dark: string
  /** Swatch halves (combo shows two source colors) */
  swatchA: string
  swatchB: string
}

/** Base solid presets — keep token hex values in sync with public/theme-color-boot.js */
const SOLID_PRESETS: ThemeColor[] = [
  {
    id: 'blue',
    label: 'Biru',
    group: 'solid',
    primary: '#0071df',
    primaryForeground: '#fafafa',
    root: '#0053b3',
    rootDark: '#071727',
    chart2Light: '#003e7b',
    chart2Dark: '#56b1ee',
    swatchA: '#0053b3',
    swatchB: '#071727',
  },
  {
    id: 'indigo',
    label: 'Nila',
    group: 'solid',
    primary: '#4d46dc',
    primaryForeground: '#fafafa',
    root: '#3b30b6',
    rootDark: '#11132c',
    chart2Light: '#2a2679',
    chart2Dark: '#9d99ec',
    swatchA: '#3b30b6',
    swatchB: '#11132c',
  },
  {
    id: 'violet',
    label: 'Ungu',
    group: 'solid',
    primary: '#7b3de9',
    primaryForeground: '#fafafa',
    root: '#6123c0',
    rootDark: '#17102c',
    chart2Light: '#442180',
    chart2Dark: '#b694f3',
    swatchA: '#6123c0',
    swatchB: '#17102c',
  },
  {
    id: 'green',
    label: 'Hijau',
    group: 'solid',
    primary: '#05893e',
    primaryForeground: '#fafafa',
    root: '#09672e',
    rootDark: '#091a0d',
    chart2Light: '#034b22',
    chart2Dark: '#75be95',
    swatchA: '#09672e',
    swatchB: '#091a0d',
  },
  {
    id: 'teal',
    label: 'Toska',
    group: 'solid',
    primary: '#00877b',
    primaryForeground: '#fafafa',
    root: '#00665d',
    rootDark: '#041a18',
    chart2Light: '#004a43',
    chart2Dark: '#55bdb6',
    swatchA: '#00665d',
    swatchB: '#041a18',
  },
  {
    id: 'orange',
    label: 'Oranye',
    group: 'solid',
    primary: '#e46212',
    primaryForeground: '#fafafa',
    root: '#b94a00',
    rootDark: '#2b1308',
    chart2Light: '#7d360a',
    chart2Dark: '#f0a97c',
    swatchA: '#b94a00',
    swatchB: '#2b1308',
  },
  {
    id: 'rose',
    label: 'Merah muda',
    group: 'solid',
    primary: '#dd3858',
    primaryForeground: '#fafafa',
    root: '#b21f41',
    rootDark: '#2b0d11',
    chart2Light: '#7a1f31',
    chart2Dark: '#ec92a3',
    swatchA: '#b21f41',
    swatchB: '#2b0d11',
  },
  {
    id: 'red',
    label: 'Merah',
    group: 'solid',
    primary: '#e11d2e',
    primaryForeground: '#fafafa',
    root: '#b71524',
    rootDark: '#2a0a0c',
    chart2Light: '#7a1520',
    chart2Dark: '#f08a94',
    swatchA: '#b71524',
    swatchB: '#2a0a0c',
  },
  {
    id: 'yellow',
    label: 'Kuning',
    group: 'solid',
    primary: '#e6b008',
    primaryForeground: '#171717',
    root: '#a67c00',
    rootDark: '#241c05',
    chart2Light: '#6b5208',
    chart2Dark: '#efd56a',
    swatchA: '#a67c00',
    swatchB: '#241c05',
  },
  {
    id: 'zinc',
    label: 'Abu-abu',
    group: 'solid',
    primary: '#3a3a40',
    primaryForeground: '#fafafa',
    root: '#262629',
    rootDark: '#121212',
    chart2Light: '#202023',
    chart2Dark: '#939396',
    swatchA: '#262629',
    swatchB: '#121212',
  },
]

/** Build combo presets: accent from A, chrome from B. */
function buildComboPresets(solids: ThemeColor[]): ThemeColor[] {
  const combos: ThemeColor[] = []
  for (let i = 0; i < solids.length; i++) {
    for (let j = 0; j < solids.length; j++) {
      if (i === j) continue
      const a = solids[i]
      const b = solids[j]
      combos.push({
        id: `${a.id}-${b.id}`,
        label: `${a.label} · ${b.label}`,
        group: 'combo',
        primary: a.primary,
        primaryForeground: a.primaryForeground,
        root: b.root,
        rootDark: b.rootDark,
        chart2Light: b.chart2Light,
        chart2Dark: b.chart2Dark,
        swatchA: a.primary,
        swatchB: b.primary,
      })
    }
  }
  return combos
}

export const THEME_COLORS: ThemeColor[] = [
  ...SOLID_PRESETS,
  ...buildComboPresets(SOLID_PRESETS),
]

export type ThemeColorId = (typeof THEME_COLORS)[number]['id']

export const SOLID_THEME_COLORS = THEME_COLORS.filter((c) => c.group === 'solid')
export const COMBO_THEME_COLORS = THEME_COLORS.filter((c) => c.group === 'combo')

const STORAGE_KEY = 'starter.theme-color'

export function getStoredThemeColorId(): ThemeColorId {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored && THEME_COLORS.some((c) => c.id === stored)) return stored
  } catch {
    // ignore
  }
  return 'blue'
}

export function getThemeColorById(id: string): ThemeColor {
  return THEME_COLORS.find((c) => c.id === id) ?? THEME_COLORS[0]
}

/** Token warna aman untuk proyeksi publik / cloud publish. */
export function resolvePublicThemeTokens(id = getStoredThemeColorId()) {
  const theme = getThemeColorById(id)
  return {
    themeColorId: theme.id,
    accentColor: theme.primary,
    accentColorDark: theme.root,
    accentForeground: theme.primaryForeground,
    chromeDark: theme.rootDark,
  }
}

export function resolveThemeMode(
  resolvedTheme: string | undefined,
): ThemeMode {
  return resolvedTheme === 'dark' ? 'dark' : 'light'
}

/**
 * Apply theme color tokens (hex only).
 * Pass `mode` from theme provider `resolvedTheme`.
 */
export function applyThemeColor(
  id: ThemeColorId,
  mode: ThemeMode = 'light',
) {
  const theme = THEME_COLORS.find((c) => c.id === id) ?? THEME_COLORS[0]
  const root = document.documentElement
  const isDark = mode === 'dark'

  root.style.setProperty('--primary', theme.primary)
  root.style.setProperty('--primary-foreground', theme.primaryForeground)
  root.style.setProperty('--ring', theme.primary)
  root.style.setProperty(
    '--root-background',
    isDark ? theme.rootDark : theme.root,
  )
  root.style.setProperty('--chart-1', theme.primary)
  root.style.setProperty(
    '--chart-2',
    isDark ? theme.chart2Dark : theme.chart2Light,
  )

  root.style.setProperty('--sidebar-primary', '#fafafa')
  root.style.setProperty('--sidebar-primary-foreground', '#171717')
  root.style.setProperty('--sidebar-foreground', '#ffffffd1')
  root.style.setProperty('--sidebar-accent', '#ffffff24')
  root.style.setProperty('--sidebar-accent-foreground', '#fafafa')

  root.dataset.themeColor = theme.id
  root.dataset.themeMode = mode

  try {
    localStorage.setItem(STORAGE_KEY, theme.id)
  } catch {
    // ignore
  }
}
