import { useEffect, useState } from 'react'
import type { AppPrefs } from '../../../shared/types'

const EVENT = 'omnitux:prefs'

/** Domyslne ustawienia z procesu glownego, wspolne dla wszystkich stron. */
export function usePrefs() {
  const [prefs, setPrefs] = useState<AppPrefs | null>(null)
  useEffect(() => {
    void window.omnitux.prefs.get().then(setPrefs)
    const on = (e: Event) => setPrefs((e as CustomEvent<AppPrefs>).detail)
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
  const update = async (next: Parameters<typeof window.omnitux.prefs.set>[0]) => {
    const p = await window.omnitux.prefs.set(next)
    window.dispatchEvent(new CustomEvent(EVENT, { detail: p }))
    return p
  }
  return { prefs, update }
}

export const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))

/** Podfolder dystrybucji w folderze nadrzednym, np. D:\WSL + debian -> D:\WSL\debian. */
export const subFolder = (parent: string, name: string) => (parent && name ? `${parent.replace(/[\\/]+$/, '')}\\${name}` : '')

/** Pierwsza wolna nazwa: debian-13, debian-13-2, debian-13-3… */
export function freeName(base: string, taken: string[]) {
  const t = taken.map((x) => x.toLowerCase())
  if (!t.includes(base.toLowerCase())) return base
  let i = 2
  while (t.includes(`${base}-${i}`.toLowerCase())) i++
  return `${base}-${i}`
}
