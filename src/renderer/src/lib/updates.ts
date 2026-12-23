import { useCallback, useEffect, useState } from 'react'
import type { UpdateInfo } from '../../../shared/types'
import { errText } from './prefs'

type State = { update: UpdateInfo | null; checking: boolean; checked: boolean; error: string }
let state: State = { update: null, checking: false, checked: false, error: '' }
const listeners = new Set<(s: State) => void>()
const set = (p: Partial<State>) => {
  state = { ...state, ...p }
  listeners.forEach((l) => l(state))
}

/** Sprawdzenie nowej wersji na GitHubie; wynik jest wspolny dla strony Start i Ustawien. */
export async function checkUpdates() {
  if (state.checking) return
  set({ checking: true, error: '' })
  try {
    const r = await window.omnitux.updates.check()
    set(r.ok ? { update: r.update, checked: true } : { error: r.error })
  } catch (e) {
    set({ error: errText(e) })
  } finally {
    set({ checking: false })
  }
}

let started = false
export function useUpdates() {
  const [s, setS] = useState(state)
  useEffect(() => {
    listeners.add(setS)
    setS(state)
    if (!started) {
      started = true
      void window.omnitux.prefs.get().then((p) => { if (p.updateCheck) void checkUpdates() })
    }
    return () => void listeners.delete(setS)
  }, [])
  return { ...s, check: useCallback(checkUpdates, []) }
}
