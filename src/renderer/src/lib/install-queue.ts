import { useEffect, useRef, useState } from 'react'
import type { BulkItem, BulkState, DesktopEnv, DistroFamily, IsoInstallOptions, StepState } from '../../../shared/types'
import { buildPlans } from '@/pages/Bulk'
import { isWayland } from '@/pages/DesktopSection'
import { errText } from './prefs'
import { tr } from './i18n'

/** Kolejka instalacji w WSL: system z ISO, potem pakiety i pulpit; nastepna pozycja startuje sama. */
export type QueueState = 'waiting' | 'installing' | 'packages' | 'desktop' | 'done' | 'failed' | 'cancelled'

export interface QueueItem {
  key: number
  options: IsoInstallOptions
  isoName: string
  family: DistroFamily
  packages: BulkItem[]
  desktop: DesktopEnv | null
  state: QueueState
  job: number | null
  steps: Record<number, StepState>
  output: string
  timings: number[]
  bulk: BulkState | null
  error?: string
  /** System dziala, ale dodatki (pakiety albo pulpit) sie nie zainstalowaly. */
  warnings: string[]
}

export const isActive = (s: QueueState) => s === 'installing' || s === 'packages' || s === 'desktop'

type JobResult = { ok: boolean; error?: string; timings?: number[] }

/** Zadanie z procesu glownego jako obietnica. Zdarzenia przed poznaniem numeru zadania sa zapamietane. */
function runJob(start: () => Promise<number>, on: { id(id: number): void; output(s: string): void; step?(i: number, st: StepState): void }): Promise<JobResult> {
  return new Promise((resolve) => {
    let id: number | null = null
    const early: { id: number; f(): void }[] = []
    const when = (j: number, f: () => void) => (id === null ? early.push({ id: j, f }) : j === id && f())
    const offs = [
      window.omnitux.gui.onJobOutput((j, c) => when(j, () => on.output(c))),
      window.omnitux.packages.onStep((j, i, st) => when(j, () => on.step?.(i, st))),
      window.omnitux.iso.onDone((j, r) => when(j, () => finish(r as JobResult)))
    ]
    const finish = (r: JobResult) => {
      offs.forEach((f) => f())
      resolve(r)
    }
    start().then(
      (j) => {
        id = j
        on.id(j)
        early.filter((e) => e.id === j).forEach((e) => e.f())
      },
      (e) => finish({ ok: false, error: errText(e) })
    )
  })
}

export function useInstallQueue(onInstalled: (item: QueueItem) => void) {
  const [items, setItems] = useState<QueueItem[]>([])
  const seq = useRef(0)
  const busy = useRef(false)
  const cb = useRef(onInstalled)
  cb.current = onInstalled
  const patch = (key: number, p: Partial<QueueItem> | ((q: QueueItem) => Partial<QueueItem>)) => setItems((l) => l.map((q) => (q.key === key ? { ...q, ...(typeof p === 'function' ? p(q) : p) } : q)))

  const installPackages = async (q: QueueItem): Promise<string | null> => {
    const name = q.options.name
    const r = await window.omnitux.bulk.check([name], q.packages)
    if (!r.ok) return r.error
    if (r.results[0]?.error) return r.results[0].error
    const all = { [name]: Object.fromEntries(q.packages.map((i) => [i.id, true])) }
    const plans = buildPlans(r.results, q.packages, all)
    if (!plans.length) return null
    return new Promise((resolve) => {
      let job: number | null = null
      let last: BulkState | null = null
      const on = (s: BulkState) => {
        last = s
        if (s.job !== job) return
        patch(q.key, { bulk: s })
        if (s.running) return
        off()
        const failed = s.distros.flatMap((d) => d.items).filter((i) => i.state === 'failed').map((i) => i.name)
        resolve(s.cancelled ? tr('Anulowano.') : failed.length ? failed.join(', ') : null)
      }
      const off = window.omnitux.bulk.onState(on)
      window.omnitux.bulk.run(plans).then((x) => {
        if (!x.ok) {
          off()
          resolve(x.error)
          return
        }
        job = x.job
        if (last) on(last)
      })
    })
  }

  const installDesktop = async (q: QueueItem, output: (s: string) => void): Promise<string | null> => {
    const name = q.options.name
    const st = await window.omnitux.gui.desktopStatus(name)
    if (!st.ok) return st.error
    const wl = isWayland(q.desktop)
    if (st.status.desktops.includes(q.desktop!) && (wl ? st.status.tools.wayland : st.status.tools.vnc)) return null
    if (st.status.family === 'other') return tr('Pulpit instaluję na razie tylko w rodzinach Debian/Ubuntu i Arch.')
    const fam = st.status.family
    const r = await runJob(() => window.omnitux.gui.installDesktopParts(name, fam, q.desktop, wl ? 'wayland' : 'vnc'), { id: () => {}, output })
    return r.ok ? null : (r.error ?? tr('Błąd'))
  }

  const run = async (q: QueueItem) => {
    const output = (s: string) => patch(q.key, (x) => ({ output: (x.output + s).slice(-100000) }))
    patch(q.key, { state: 'installing', steps: {}, output: '', error: undefined, warnings: [] })
    const r = await runJob(() => window.omnitux.iso.install(q.options), {
      id: (job) => patch(q.key, { job }),
      output,
      step: (i, st) => patch(q.key, (x) => ({ steps: { ...x.steps, [i]: st } }))
    })
    if (!r.ok) {
      patch(q.key, { state: r.error === tr('Anulowano.') ? 'cancelled' : 'failed', error: r.error })
      return
    }
    patch(q.key, { timings: r.timings ?? [] })
    cb.current(q)
    const warnings: string[] = []
    const extra = async (label: string, f: () => Promise<string | null>) => {
      const err = await f().catch(errText)
      if (err) warnings.push(`${label}: ${err}`)
    }
    if (q.packages.length) {
      patch(q.key, { state: 'packages' })
      await extra(tr('Pakiety'), () => installPackages(q))
    }
    if (q.desktop) {
      patch(q.key, { state: 'desktop' })
      await extra(tr('Pulpit'), () => installDesktop(q, output))
    }
    // Haslo nie jest juz potrzebne.
    patch(q.key, (x) => ({ state: 'done', warnings, options: { ...x.options, password: '' } }))
  }

  useEffect(() => {
    if (busy.current) return
    const next = items.find((q) => q.state === 'waiting')
    if (!next) return
    busy.current = true
    run(next)
      .catch((e) => patch(next.key, { state: 'failed', error: errText(e) }))
      .finally(() => {
        busy.current = false
        // Nowa tablica budzi ten efekt, wiec startuje nastepna pozycja.
        setItems((l) => [...l])
      })
  }, [items]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    items,
    active: items.find((q) => isActive(q.state)) ?? null,
    add: (x: Pick<QueueItem, 'options' | 'isoName' | 'family' | 'packages' | 'desktop'>) =>
      setItems((l) => [...l, { ...x, key: ++seq.current, state: 'waiting', job: null, steps: {}, output: '', timings: [], bulk: null, warnings: [] }]),
    remove: (key: number) => setItems((l) => l.filter((q) => q.key !== key || isActive(q.state))),
    retry: (key: number) => patch(key, { state: 'waiting', error: undefined })
  }
}
