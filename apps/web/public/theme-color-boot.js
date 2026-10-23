/**
 * Blocking boot script: applies stored theme color + dark class before first paint.
 * Keep SOLIDS in sync with SOLID_PRESETS in src/lib/theme-color.ts.
 */
;(function () {
  var STORAGE_KEY = 'starter.theme-color'
  var THEME_STORAGE_KEY = 'theme'

  /** @type {Record<string, { primary: string, primaryForeground: string, root: string, rootDark: string, chart2Light: string, chart2Dark: string }>} */
  var SOLIDS = {
    blue: {
      primary: '#0071df',
      primaryForeground: '#fafafa',
      root: '#0053b3',
      rootDark: '#071727',
      chart2Light: '#003e7b',
      chart2Dark: '#56b1ee',
    },
    indigo: {
      primary: '#4d46dc',
      primaryForeground: '#fafafa',
      root: '#3b30b6',
      rootDark: '#11132c',
      chart2Light: '#2a2679',
      chart2Dark: '#9d99ec',
    },
    violet: {
      primary: '#7b3de9',
      primaryForeground: '#fafafa',
      root: '#6123c0',
      rootDark: '#17102c',
      chart2Light: '#442180',
      chart2Dark: '#b694f3',
    },
    green: {
      primary: '#05893e',
      primaryForeground: '#fafafa',
      root: '#09672e',
      rootDark: '#091a0d',
      chart2Light: '#034b22',
      chart2Dark: '#75be95',
    },
    teal: {
      primary: '#00877b',
      primaryForeground: '#fafafa',
      root: '#00665d',
      rootDark: '#041a18',
      chart2Light: '#004a43',
      chart2Dark: '#55bdb6',
    },
    orange: {
      primary: '#e46212',
      primaryForeground: '#fafafa',
      root: '#b94a00',
      rootDark: '#2b1308',
      chart2Light: '#7d360a',
      chart2Dark: '#f0a97c',
    },
    rose: {
      primary: '#dd3858',
      primaryForeground: '#fafafa',
      root: '#b21f41',
      rootDark: '#2b0d11',
      chart2Light: '#7a1f31',
      chart2Dark: '#ec92a3',
    },
    red: {
      primary: '#e11d2e',
      primaryForeground: '#fafafa',
      root: '#b71524',
      rootDark: '#2a0a0c',
      chart2Light: '#7a1520',
      chart2Dark: '#f08a94',
    },
    yellow: {
      primary: '#e6b008',
      primaryForeground: '#171717',
      root: '#a67c00',
      rootDark: '#241c05',
      chart2Light: '#6b5208',
      chart2Dark: '#efd56a',
    },
    zinc: {
      primary: '#3a3a40',
      primaryForeground: '#fafafa',
      root: '#262629',
      rootDark: '#121212',
      chart2Light: '#202023',
      chart2Dark: '#939396',
    },
  }

  function getStoredThemeColorId() {
    try {
      var stored = localStorage.getItem(STORAGE_KEY)
      if (stored && (SOLIDS[stored] || isComboId(stored))) return stored
    } catch (_e) {
      /* ignore */
    }
    return 'blue'
  }

  function isComboId(id) {
    var parts = id.split('-')
    if (parts.length !== 2) return false
    return Boolean(SOLIDS[parts[0]] && SOLIDS[parts[1]])
  }

  function resolveTheme(id) {
    if (SOLIDS[id]) {
      return { id: id, tokens: SOLIDS[id] }
    }
    var parts = id.split('-')
    if (parts.length === 2 && SOLIDS[parts[0]] && SOLIDS[parts[1]]) {
      var accent = SOLIDS[parts[0]]
      var chrome = SOLIDS[parts[1]]
      return {
        id: id,
        tokens: {
          primary: accent.primary,
          primaryForeground: accent.primaryForeground,
          root: chrome.root,
          rootDark: chrome.rootDark,
          chart2Light: chrome.chart2Light,
          chart2Dark: chrome.chart2Dark,
        },
      }
    }
    return { id: 'blue', tokens: SOLIDS.blue }
  }

  function resolveThemeMode() {
    try {
      var theme = localStorage.getItem(THEME_STORAGE_KEY)
      if (theme === 'dark') return 'dark'
      if (theme === 'light') return 'light'
      if (theme === 'system' || !theme) {
        return window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
      }
    } catch (_e) {
      /* ignore */
    }
    return 'light'
  }

  function applyThemeColor(id, mode) {
    var resolved = resolveTheme(id)
    var theme = resolved.tokens
    var rootEl = document.documentElement
    var isDark = mode === 'dark'

    rootEl.style.setProperty('--primary', theme.primary)
    rootEl.style.setProperty('--primary-foreground', theme.primaryForeground)
    rootEl.style.setProperty('--ring', theme.primary)
    rootEl.style.setProperty(
      '--root-background',
      isDark ? theme.rootDark : theme.root,
    )
    rootEl.style.setProperty('--chart-1', theme.primary)
    rootEl.style.setProperty(
      '--chart-2',
      isDark ? theme.chart2Dark : theme.chart2Light,
    )

    rootEl.style.setProperty('--sidebar-primary', '#fafafa')
    rootEl.style.setProperty('--sidebar-primary-foreground', '#171717')
    rootEl.style.setProperty('--sidebar-foreground', '#ffffffd1')
    rootEl.style.setProperty('--sidebar-accent', '#ffffff24')
    rootEl.style.setProperty('--sidebar-accent-foreground', '#fafafa')

    rootEl.dataset.themeColor = resolved.id
    rootEl.dataset.themeMode = mode
  }

  function applyColorScheme(mode) {
    if (mode === 'dark') {
      document.documentElement.classList.add('dark')
      document.documentElement.style.colorScheme = 'dark'
    } else {
      document.documentElement.classList.remove('dark')
      document.documentElement.style.colorScheme = 'light'
    }
  }

  var mode = resolveThemeMode()
  applyColorScheme(mode)
  applyThemeColor(getStoredThemeColorId(), mode)
})()
