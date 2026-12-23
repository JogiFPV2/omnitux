import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { tr } from '@/lib/i18n'
import type { TaskInfo, TaskKind } from '../../../shared/types'

/** Lista zadan z centrum zadan (proces glowny). Jedna subskrypcja na cale okno. */
const Ctx = createContext<TaskInfo[]>([])

export function TasksProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<TaskInfo[]>([])
  useEffect(() => {
    const api = window.omnitux.tasks
    if (!api) return
    api.list().then(setList)
    return api.onUpdate(setList)
  }, [])
  return <Ctx.Provider value={list}>{children}</Ctx.Provider>
}

export function useTasks() {
  return useContext(Ctx)
}

/** Zadania pasujace do filtra; najpierw trwajace, potem najnowsze. */
export function useTaskList(filter: (t: TaskInfo) => boolean) {
  return useTasks()
    .filter(filter)
    .sort((a, b) => (a.state === 'running' ? 0 : 1) - (b.state === 'running' ? 0 : 1) || b.startedAt - a.startedAt)
}

export function useTask(id: number | null | undefined) {
  const list = useTasks()
  return id == null ? undefined : list.find((t) => t.id === id)
}

/** Strona w menu bocznym, na ktorej widac dane zadanie. */
export function taskPage(kind: TaskKind): string {
  if (kind === 'iso-install') return 'wsl'
  if (kind === 'disk-install') return 'disk'
  if (kind === 'disk-op') return 'partitions'
  if (kind === 'download') return 'download'
  if (kind === 'bulk') return 'bulk'
  if (kind === 'plugin') return 'plugins'
  if (kind === 'app-update') return 'settings'
  return 'distros'
}

/** „zostało ok. 2 min”; pierwsze sekundy pomijamy, bo szacunek jest wtedy przypadkowy. */
export function formatEta(t: TaskInfo) {
  if (!t.eta || t.state !== 'running' || Date.now() - t.startedAt < 5000) return ''
  return t.eta < 60 ? tr('zostało ok. {0} s', Math.max(5, Math.ceil(t.eta / 5) * 5)) : tr('zostało ok. {0} min', Math.round(t.eta / 60))
}

export const clock = (ms: number) => `${Math.floor(Math.round(ms / 1000) / 60)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`

export function formatSpeed(bps?: number) {
  if (!bps || bps <= 0) return ''
  return bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/s` : `${Math.round(bps / 1024)} KB/s`
}
