import { app, net } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { WebContents } from 'electron'
import type { UpdateInfo } from '../shared/types'
import { nextJobId } from './gui'
import { log } from './log'
import { getPrefs } from './prefs'
import { isCancelled, listTasks, taskSender } from './tasks'
import { tr } from './i18n'

/** Aktualizacja aplikacji z wydan na GitHubie. Suma SHA-256 pochodzi z API GitHuba (pole digest). */
const API = 'https://api.github.com/repos/JogiFPV2/omnitux/releases?per_page=20'

interface Release {
  tag_name: string
  prerelease: boolean
  draft: boolean
  html_url: string
  body: string | null
  assets: { name: string; browser_download_url: string; size: number; digest?: string | null }[]
}

/** Porownanie wersji typu 1.0.0-beta.6 (wydanie bez dopisku jest nowsze od wersji beta). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.replace(/^v/, '').split(/-(.*)/)
    return { core: core.split('.').map(Number), pre: pre ? pre.split('.') : null }
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) {
    const d = (x.core[i] || 0) - (y.core[i] || 0)
    if (d) return Math.sign(d)
  }
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1
    if (p === q) continue
    const np = /^\d+$/.test(p)
    const nq = /^\d+$/.test(q)
    if (np && nq) return Math.sign(Number(p) - Number(q))
    if (np !== nq) return np ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

const portable = () => process.env.PORTABLE_EXECUTABLE_FILE || ''

let latest: { release: Release; asset: Release['assets'][number] } | null = null

export async function checkUpdate(): Promise<{ ok: true; update: UpdateInfo | null } | { ok: false; error: string }> {
  const res = await net.fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OMNITUX' } })
  if (!res.ok) return { ok: false, error: tr('Serwer zwrócił kod {0}', res.status) }
  const list = (await res.json()) as Release[]
  const test = getPrefs().updateTest
  const file = portable() ? 'OMNITUX-portable.exe' : 'OMNITUX-Setup.exe'
  latest = null
  for (const r of list) {
    const asset = r.assets.find((a) => a.name === file)
    if (r.draft || !asset || (r.prerelease && !test)) continue
    if (compareVersions(r.tag_name, app.getVersion()) <= 0) continue
    if (!latest || compareVersions(r.tag_name, latest.release.tag_name) > 0) latest = { release: r, asset }
  }
  if (!latest) return { ok: true, update: null }
  const { release: r, asset } = latest
  return { ok: true, update: { version: r.tag_name.replace(/^v/, ''), test: r.prerelease, notes: (r.body ?? '').slice(0, 4000), sizeBytes: asset.size, url: r.html_url } }
}

/** Pobiera nowa wersje, sprawdza sume i uruchamia instalator (albo nowy plik przenosny). quit zamyka aplikacje. */
export function installUpdate(sender: WebContents, quit: () => void): number {
  if (!latest) throw new Error(tr('Najpierw sprawdź aktualizacje.'))
  if (listTasks().some((t) => t.state === 'running')) throw new Error(tr('Poczekaj, aż skończą się trwające zadania.'))
  const { release, asset } = latest
  const version = release.tag_name.replace(/^v/, '')
  const id = nextJobId()
  const ctl = new AbortController()
  const send = taskSender(sender, id, { kind: 'app-update', title: tr('Aktualizacja OMNITUX do {0}', version), cancel: () => ctl.abort() })
  ;(async () => {
    const old = portable()
    // Dzialajacego pliku przenosnego nie da sie podmienic, wiec nowy zapisujemy obok, z numerem wersji.
    const target = old ? join(dirname(old), `OMNITUX-portable-${version}.exe`) : join(app.getPath('temp'), `OMNITUX-Setup-${version}.exe`)
    try {
      const want = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1]?.toLowerCase()
      if (!want) throw new Error(tr('To wydanie nie ma sumy kontrolnej, więc go nie instaluję. Pobierz je ze strony.'))
      const res = await net.fetch(asset.browser_download_url, { signal: ctl.signal })
      if (!res.ok || !res.body) throw new Error(tr('Serwer zwrócił kod {0}', res.status))
      await mkdir(dirname(target), { recursive: true })
      const hash = createHash('sha256')
      const file = createWriteStream(target)
      const opened = new Promise<void>((ok, bad) => { file.once('open', () => ok()); file.once('error', bad) })
      await opened
      let done = 0
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        hash.update(chunk)
        done += chunk.length
        if (!file.write(chunk)) await new Promise<void>((ok) => file.once('drain', () => ok()))
        send('job:progress', done, asset.size)
      }
      await new Promise<void>((ok, bad) => file.end((e?: Error | null) => (e ? bad(e) : ok())))
      if (hash.digest('hex') !== want) throw new Error(tr('Suma SHA-256 pobranego {0} się nie zgadza.', asset.name))
      send('job:done', { ok: true })
      log('update', version, target)
      // /S = cicho do tego samego folderu, --force-run = uruchom po instalacji (electron-builder NSIS).
      spawn(target, old ? [] : ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
      setTimeout(quit, 800)
    } catch (e) {
      await rm(target, { force: true }).catch(() => {})
      const msg = isCancelled(id) ? tr('Anulowano.') : e instanceof Error ? e.message : String(e)
      log('update', msg)
      send('job:done', { ok: false, error: msg })
    }
  })()
  return id
}

