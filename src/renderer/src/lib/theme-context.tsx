import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { applyTheme, BUILTIN_THEMES, cssColorToHex, DEFAULT_THEME_ID, type Mode, type Theme } from './themes'

const STORAGE_KEY = 'omnitux.theme.v1'

interface Stored {
  themeId: string
  mode: Mode
  custom: Theme[]
}

function load(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const s = JSON.parse(raw) as Partial<Stored> & { look?: number }
      const custom = Array.isArray(s.custom) ? s.custom : []
      // Wersja 0.12: nowy domyslny wyglad. Wlasne motywy zostaja, wybor wraca raz na Pastel.
      if ((s.look ?? 1) < 2) return { themeId: DEFAULT_THEME_ID, mode: 'system', custom }
      return { themeId: s.themeId ?? DEFAULT_THEME_ID, mode: s.mode ?? 'system', custom }
    }
  } catch {
    /* brak zapisanych ustawien */
  }
  return { themeId: DEFAULT_THEME_ID, mode: 'system', custom: [] }
}

interface ThemeCtx {
  themes: Theme[]
  theme: Theme
  mode: Mode
  isDark: boolean
  setThemeId(id: string): void
  setMode(mode: Mode): void
  addTheme(theme: Omit<Theme, 'id'>): Theme
  removeTheme(id: string): void
}

const Ctx = createContext<ThemeCtx | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Stored>(load)
  const media = useMemo(() => window.matchMedia('(prefers-color-scheme: dark)'), [])
  const [systemDark, setSystemDark] = useState(media.matches)

  useEffect(() => {
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [media])

  const themes = useMemo(() => [...BUILTIN_THEMES, ...state.custom], [state.custom])
  const theme = themes.find((t) => t.id === state.themeId) ?? BUILTIN_THEMES[0]
  const isDark = state.mode === 'system' ? systemDark : state.mode === 'dark'

  useEffect(() => {
    applyTheme(theme, isDark)
    window.omnitux?.setTitleBarColors({ background: cssColorToHex('background'), symbol: cssColorToHex('muted-foreground') })
  }, [theme, isDark])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, look: 2 }))
    } catch {
      /* zapis nie jest krytyczny */
    }
  }, [state])

  const setThemeId = useCallback((themeId: string) => setState((s) => ({ ...s, themeId })), [])
  const setMode = useCallback((mode: Mode) => setState((s) => ({ ...s, mode })), [])
  const addTheme = useCallback((t: Omit<Theme, 'id'>) => {
    const created: Theme = { ...t, id: `custom-${Date.now().toString(36)}` }
    setState((s) => ({ ...s, custom: [...s.custom, created], themeId: created.id }))
    return created
  }, [])
  const removeTheme = useCallback(
    (id: string) =>
      setState((s) => ({ ...s, custom: s.custom.filter((t) => t.id !== id), themeId: s.themeId === id ? 'neutral' : s.themeId })),
    []
  )

  return (
    <Ctx.Provider value={{ themes, theme, mode: state.mode, isDark, setThemeId, setMode, addTheme, removeTheme }}>{children}</Ctx.Provider>
  )
}

export function useTheme() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useTheme poza ThemeProvider')
  return ctx
}
