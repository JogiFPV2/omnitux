import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

/** Co robi klikniecie ikony pluginu na pasku. */
export type BarMode = 'dropdown' | 'navigate' | 'inline'

export interface BarItem {
  /** "<plugin>:<widok>" */
  key: string
  mode: BarMode
}

export interface BarSettings {
  enabled: boolean
  position: 'top' | 'bottom'
  items: BarItem[]
}

const KEY = 'omnitux.pluginbar.v1'
const DEFAULTS: BarSettings = { enabled: false, position: 'top', items: [] }

function load(): BarSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    /* brak localStorage */
  }
  return DEFAULTS
}

interface Ctx {
  bar: BarSettings
  update(patch: Partial<BarSettings>): void
  setItem(key: string, item: BarItem | null): void
}
const BarCtx = createContext<Ctx>({ bar: DEFAULTS, update: () => {}, setItem: () => {} })

export function PluginBarProvider({ children }: { children: ReactNode }) {
  const [bar, setBar] = useState<BarSettings>(load)
  const save = useCallback((next: BarSettings) => {
    setBar(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* nie krytyczne */
    }
  }, [])
  const update = useCallback((patch: Partial<BarSettings>) => save({ ...bar, ...patch }), [bar, save])
  const setItem = useCallback(
    (key: string, item: BarItem | null) => {
      const items = bar.items.filter((i) => i.key !== key)
      const idx = bar.items.findIndex((i) => i.key === key)
      if (item) items.splice(idx < 0 ? items.length : idx, 0, item)
      save({ ...bar, items })
    },
    [bar, save]
  )
  return <BarCtx.Provider value={{ bar, update, setItem }}>{children}</BarCtx.Provider>
}

export const usePluginBar = () => useContext(BarCtx)
