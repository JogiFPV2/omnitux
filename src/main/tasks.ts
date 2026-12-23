import { execFile } from 'node:child_process'
import { BrowserWindow, Notification, type WebContents } from 'electron'
import type { TaskInfo, TaskKind } from '../shared/types'
import { log } from './log'
import { tr } from './i18n'
import { getPrefs } from './prefs'

/**
 * Centrum zadan: kazda dluzsza operacja (instalacja, pobieranie, eksport, pakiety…) jest tu widoczna
 * z postepem i, jesli sie da, z przyciskiem Anuluj. Okno dostaje liste przez zdarzenie "tasks:update".
 */

const ENV = { ...process.env, WSL_UTF8: '1' }

interface Entry {
  info: TaskInfo
  cancel?: () => void | Promise<void>
  cancelled: boolean
  lastBytes?: { n: number; t: number }
}

const tasks = new Map<number, Entry>()
let timer: NodeJS.Timeout | null = null

function broadcast(now = false) {
  const send = () => {
    timer = null
    const list = listTasks()
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('tasks:update', list)
  }
  if (now) {
    if (timer) clearTimeout(timer)
    send()
  } else if (!timer) timer = setTimeout(send, 200)
}

export function listTasks(): TaskInfo[] {
  return [...tasks.values()].map((e) => e.info)
}

export interface TaskMeta {
  kind: TaskKind
  title: string
  distro?: string
  /** Liczba krokow (job:step) – postep calosci liczony z krokow, gdy nie ma bajtow. */
  steps?: number
  /** Ktory krok ma pasek bajtow (job:progress) i jaka czesc calosci zajmuje: [indeks, od %, do %]. */
  bytesStep?: [number, number, number]
  /** Jednostka liczb z job:progress w bajtach (instalacje ISO podaja KB = 1024). */
  unit?: number
  cancel?: () => void | Promise<void>
  /** Przerwanie moze zostawic cos w polowie (np. partycje) – okno pyta o potwierdzenie. */
  risky?: boolean
}

export function taskBegin(id: number, meta: TaskMeta) {
  tasks.set(id, {
    cancelled: false,
    cancel: meta.cancel,
    info: {
      id,
      kind: meta.kind,
      title: meta.title,
      distro: meta.distro,
      percent: -1,
      cancellable: !!meta.cancel,
      risky: !!meta.risky,
      state: 'running',
      startedAt: Date.now()
    }
  })
  broadcast(true)
}

export function taskUpdate(id: number, patch: Partial<Pick<TaskInfo, 'percent' | 'detail' | 'speed' | 'step' | 'title'>>) {
  const e = tasks.get(id)
  if (!e || e.info.state !== 'running') return
  Object.assign(e.info, patch)
  if ('step' in patch) {
    e.info.eta = undefined
    e.lastBytes = undefined
  }
  broadcast()
}

/** Postep w bajtach: liczy procent, opis „x z y” i predkosc. */
export function taskBytes(id: number, done: number, total: number, range: [number, number] = [0, 100]) {
  const e = tasks.get(id)
  if (!e || e.info.state !== 'running') return
  const t = Date.now()
  if (e.lastBytes && t - e.lastBytes.t >= 700) {
    const v = ((done - e.lastBytes.n) * 1000) / (t - e.lastBytes.t)
    e.info.speed = v >= 0 ? (e.info.speed ? e.info.speed * 0.6 + v * 0.4 : v) : e.info.speed
    e.lastBytes = { n: done, t }
  } else if (!e.lastBytes) e.lastBytes = { n: done, t }
  e.info.eta = total > 0 && e.info.speed && e.info.speed > 0 && done > 0 && done < total ? Math.round((total - done) / e.info.speed) : undefined
  const frac = total > 0 ? Math.min(1, done / total) : -1
  e.info.percent = frac < 0 ? -1 : range[0] + (range[1] - range[0]) * frac
  e.info.detail = total > 0 ? `${gb(done)} / ${gb(total)}` : gb(done)
  broadcast()
}

const gb = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${Math.round(n / 1048576)} MB`)

export function taskEnd(id: number, ok: boolean, error?: string) {
  const e = tasks.get(id)
  if (!e) return
  e.info.state = e.cancelled ? 'cancelled' : ok ? 'done' : 'failed'
  e.info.error = e.cancelled ? undefined : error
  e.info.percent = ok ? 100 : e.info.percent
  e.info.speed = undefined
  e.info.eta = undefined
  e.info.cancellable = false
  broadcast(true)
  if (!e.cancelled) notifyEnd(e.info)
  // Zakonczone zadanie zostaje chwile widoczne, zeby bylo widac wynik.
  setTimeout(() => {
    tasks.delete(id)
    broadcast(true)
  }, ok || e.cancelled ? 6000 : 20000)
}

/** Powiadomienie Windows po dluzszym zadaniu, gdy okno nie jest na wierzchu. */
function notifyEnd(t: TaskInfo) {
  try {
    if (Date.now() - t.startedAt < 15000 || !getPrefs().notify) return
    const wins = BrowserWindow.getAllWindows()
    if (wins.some((w) => w.isFocused())) return
    // Miganie na pasku zadan dziala zawsze, takze w wersji przenosnej (Windows moze nie pokazac jej powiadomien).
    wins[0]?.flashFrame(true)
    if (!Notification.isSupported()) return
    const n = new Notification({ title: t.state === 'done' ? tr('Gotowe: {0}', t.title) : tr('Nie udało się: {0}', t.title), body: t.state === 'done' ? '' : (t.error ?? '').slice(0, 200) })
    n.on('click', () => {
      const w = wins[0]
      if (!w || w.isDestroyed()) return
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
    })
    n.show()
  } catch (err) {
    log('powiadomienie', String(err))
  }
}

export function isCancelled(id: number) {
  return tasks.get(id)?.cancelled ?? false
}

export async function cancelTask(id: number) {
  const e = tasks.get(id)
  if (!e || e.cancelled || e.info.state !== 'running' || !e.cancel) return
  e.cancelled = true
  e.info.detail = tr('Przerywanie…')
  e.info.cancellable = false
  broadcast(true)
  try {
    await e.cancel()
  } catch (err) {
    log('task cancel', id, String(err))
  }
}

export function dismissTask(id: number) {
  const e = tasks.get(id)
  if (e && e.info.state !== 'running') {
    tasks.delete(id)
    broadcast(true)
  }
}

/**
 * Zamiast sender.send dla zadan z dziennikiem: przekazuje zdarzenia do okna i aktualizuje centrum zadan
 * (job:progress -> procent i predkosc, job:step -> krok, job:done -> koniec).
 */
export function taskSender(sender: WebContents, id: number, meta: TaskMeta, stepLabels?: string[]) {
  taskBegin(id, { ...meta, steps: meta.steps ?? stepLabels?.length })
  let step = 0
  const steps = meta.steps ?? stepLabels?.length ?? 0
  return (ch: string, ...a: unknown[]) => {
    if (!sender.isDestroyed()) sender.send(ch, id, ...a)
    if (ch === 'job:step') {
      const [i, st] = a as [number, string]
      if (st === 'running') {
        step = i
        const label = stepLabels?.[i]
        taskUpdate(id, {
          step: steps ? tr('Krok {0} z {1}', i + 1, steps) + (label ? ` · ${label}` : '') : label,
          percent: steps && meta.bytesStep?.[0] !== i ? (i / steps) * 100 : tasks.get(id)?.info.percent ?? -1,
          detail: undefined,
          speed: undefined
        })
      }
    } else if (ch === 'job:progress') {
      const u = meta.unit ?? 1
      const [done, total] = (a as [number, number]).map((x) => x * u) as [number, number]
      const bs = meta.bytesStep
      if (bs && bs[0] === step) taskBytes(id, done, total, [bs[1], bs[2]])
      else if (!bs) taskBytes(id, done, total)
    } else if (ch === 'job:done') {
      const r = a[0] as { ok: boolean; error?: string }
      taskEnd(id, r.ok, r.error)
    }
  }
}

// ---------- Zatrzymywanie pracy w Linuksie ----------

/**
 * Proces wsl.exe mozna zabic, ale polecenie w Linuksie zwykle dziala dalej. Dlatego skrypt startuje
 * we wlasnej grupie procesow (setsid), a jej numer trafia do pliku – po nim konczymy cala grupe.
 */
export function wrapLinux(args: string[], tag: string): string[] {
  const i = args.indexOf('--exec')
  if (i < 0 || args.length < i + 4) return args
  const [shell, flag, script, ...rest] = args.slice(i + 1)
  if (!/^(ba)?sh$/.test(shell) || !/^-[a-z]*c$/.test(flag)) return args
  const wrapped = `echo $$ > /tmp/omnitux-${tag}.pid\n${script}`
  return [...args.slice(0, i + 1), 'sh', '-c', 'if command -v setsid >/dev/null 2>&1; then exec setsid -w "$@"; else exec "$@"; fi', 'omnitux', shell, flag, wrapped, ...rest]
}

/** Konczy grupe procesow zadania w dystrybucji i sprzata po menedzerze pakietow. */
export function killLinux(distro: string, tag: string): Promise<void> {
  const script = `f=/tmp/omnitux-${tag}.pid
if [ -f "$f" ]; then p=$(cat "$f"); for s in TERM KILL; do pkill -$s -g "$p" 2>/dev/null || kill -$s -- -"$p" 2>/dev/null || { pkill -$s -P "$p" 2>/dev/null; kill -$s "$p" 2>/dev/null; }; sleep 1; done; rm -f "$f"; fi
if command -v dpkg >/dev/null; then pgrep -x 'apt-get|apt|dpkg' >/dev/null || DEBIAN_FRONTEND=noninteractive dpkg --configure -a >/dev/null 2>&1; fi
if command -v pacman >/dev/null; then pgrep -x pacman >/dev/null || rm -f /var/lib/pacman/db.lck; fi
true`
  return new Promise((resolve) => {
    execFile('wsl.exe', ['-d', distro, '-u', 'root', '--exec', 'sh', '-c', script], { windowsHide: true, env: ENV, timeout: 60000 }, () => resolve())
  })
}
