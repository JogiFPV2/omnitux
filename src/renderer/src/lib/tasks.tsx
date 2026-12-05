import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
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
  return 'distros'
}

export function formatSpeed(bps?: number) {
  if (!bps || bps <= 0) return ''
  return bps >= 1048576 ? `${(bps / 1048576).toFixed(1)} MB/s` : `${Math.round(bps / 1024)} KB/s`
}
