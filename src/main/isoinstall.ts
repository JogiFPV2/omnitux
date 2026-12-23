import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import os from 'node:os'
import { net, type WebContents } from 'electron'
import type { IsoInfo, IsoInstallOptions } from '../shared/types'
import { BUILD, CONFIGURE, DETECT, EXTRACT, SEED, SHARE_ROOT } from './iso-scripts'
import { nextJobId } from './gui'
import { isCancelled, killLinux, taskSender, wrapLinux } from './tasks'
import { savedPassword } from './prefs'
import { readLayout, type IsoLayout } from './isofs'
import { log } from './log'
import { tr } from './i18n'

/** Ukryta dystrybucja Alpine, w ktorej rozpakowujemy ISO (montowanie loop/squashfs/overlay i GNU tar). */
export const HELPER = 'omnitux-helper'
const ENV = { ...process.env, WSL_UTF8: '1' }
const ALPINE = 'https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/x86_64/'
const NAME_RE = /^[A-Za-z0-9._-]+$/
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/

const dataDir = () => join(process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local'), 'OMNITUX')

type Out = (s: string) => void

/** Uruchamia proces; wyjscie idzie do out (jesli podane) i jest zwracane. */
export function exec(file: string, args: string[], out?: Out, stdin?: string, ctl?: { child: ChildProcess | null }): Promise<{ code: number; text: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { windowsHide: true, env: ENV })
    if (ctl) ctl.child = child
    let text = ''
    const on = (d: Buffer) => {
      const s = String(d).replace(/\0/g, '')
      text += s
      if (text.length > 400000) text = text.slice(-200000)
      out?.(s)
    }
    child.stdout.on('data', on)
    child.stderr.on('data', on)
    child.on('error', (e) => resolve({ code: 1, text: text + e.message }))
    child.on('close', (c) => resolve({ code: c ?? 1, text }))
    if (stdin !== undefined) child.stdin.end(stdin)
    else child.stdin.end()
  })
}

/**
 * Potok wsl.exe (pomocnik, tar na stdout) -> wsl.exe --import ... - (tar ze stdin).
 * stderr pomocnika idzie do onLog (postep i dziennik), wyjscie importu do out.
 */
function pipeImport(src: string[], dst: string[], onLog: Out, out: Out, ctl: { child: ChildProcess | null; child2?: ChildProcess | null }): Promise<{ code: number; error?: string }> {
  return new Promise((resolve) => {
    const a = spawn('wsl.exe', src, { windowsHide: true, env: ENV })
    const b = spawn('wsl.exe', dst, { windowsHide: true, env: ENV })
    ctl.child = a
    ctl.child2 = b
    let codeA: number | null = null
    let codeB: number | null = null
    let errB = ''
    const finish = () => {
      if (codeA === null || codeB === null) return
      const code = codeA !== 0 ? codeA : codeB
      resolve({ code, error: code === 0 ? undefined : codeB !== 0 && errB.trim() ? errB.trim().split(/\r?\n/).slice(-3).join('\n') : undefined })
    }
    a.stdout.pipe(b.stdin)
    a.stdin.end()
    // Zamkniety import (np. blad) nie moze wywrocic aplikacji przez EPIPE.
    b.stdin.on('error', () => {})
    a.stdout.on('error', () => {})
    a.stderr.on('data', (d: Buffer) => onLog(String(d).replace(/\0/g, '')))
    const onB = (d: Buffer) => {
      const s = String(d).replace(/\0/g, '')
      errB = (errB + s).slice(-4000)
      out(s)
    }
    b.stdout.on('data', onB)
    b.stderr.on('data', onB)
    a.on('error', (e) => { onLog(e.message + '\n'); codeA = 1; b.kill(); finish() })
    b.on('error', (e) => { out(e.message + '\n'); codeB = 1; a.kill(); finish() })
    a.on('close', (c) => { codeA = c ?? 1; if (codeA !== 0) b.kill(); finish() })
    b.on('close', (c) => { codeB = c ?? 1; if (codeB !== 0) a.kill(); finish() })
  })
}

export const wslRoot = (distro: string, script: string, args: string[] = []) => ['-d', distro, '-u', 'root', '--exec', 'sh', '-c', script, 'sh', ...args]

export async function distroNames(): Promise<string[]> {
  const r = await exec('wsl.exe', ['--list', '--quiet'])
  return r.code === 0 ? r.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []
}

async function helperReady() {
  if (!(await distroNames()).includes(HELPER)) return false
  const r = await exec('wsl.exe', wslRoot(HELPER, 'tar --version | grep -q GNU && command -v losetup >/dev/null && command -v du >/dev/null'))
  return r.code === 0
}

async function download(url: string): Promise<Buffer> {
  const res = await net.fetch(url)
  if (!res.ok) throw new Error(tr('Pobieranie nie powiodło się ({0}): {1}', res.status, url))
  return Buffer.from(await res.arrayBuffer())
}

/** Pobiera Alpine minirootfs (ok. 4 MB), importuje jako ukryta dystrybucje i doinstalowuje narzedzia. */
export async function ensureHelper(out: Out) {
  if (await helperReady()) {
    out(tr('Pomocnik jest gotowy.\n'))
    return
  }
  const names = await distroNames()
  if (!names.includes(HELPER)) {
    out(tr('Pobieram listę wydań Alpine…\n'))
    const yaml = (await download(ALPINE + 'latest-releases.yaml')).toString('utf8')
    const block = yaml.split(/\n-\s*\n|\n-\s+(?=\w+:)/).find((b) => /flavor:\s*alpine-minirootfs/.test(b))
    const file = block?.match(/file:\s*(\S+)/)?.[1]
    const sha = block?.match(/sha256:\s*([0-9a-f]{64})/)?.[1]
    if (!file || !sha) throw new Error(tr('Nie znalazłem Alpine minirootfs w latest-releases.yaml.'))
    out(tr('Pobieram {0}…\n', file))
    const buf = await download(ALPINE + file)
    const got = createHash('sha256').update(buf).digest('hex')
    if (got !== sha) throw new Error(tr('Suma SHA-256 pobranego Alpine się nie zgadza. Spróbuj ponownie.'))
    const dir = join(dataDir(), 'helper')
    await mkdir(dir, { recursive: true })
    const tar = join(dataDir(), file)
    await writeFile(tar, buf)
    out(tr('Importuję pomocnika do WSL…\n'))
    const r = await exec('wsl.exe', ['--import', HELPER, dir, tar, '--version', '2'], out)
    await rm(tar, { force: true })
    if (r.code !== 0) throw new Error(tr('Import pomocnika do WSL nie powiódł się.'))
  }
  out(tr('Instaluję narzędzia w pomocniku (tar, coreutils, util-linux)…\n'))
  const r = await exec('wsl.exe', wslRoot(HELPER, 'apk update >/dev/null && apk add --no-cache tar coreutils util-linux'), out)
  if (r.code !== 0) throw new Error(tr('Nie udało się doinstalować narzędzi w pomocniku (potrzebny internet w WSL).'))
  if (!(await helperReady())) throw new Error(tr('Pomocnik nie działa poprawnie.'))
}

export async function helperState() {
  return { installed: (await distroNames()).includes(HELPER) }
}

export async function removeHelper() {
  const r = await exec('wsl.exe', ['--unregister', HELPER])
  return r.code === 0 ? { ok: true as const } : { ok: false as const, error: r.text.trim() || tr('Nie udało się usunąć pomocnika.') }
}

function between(text: string) {
  const m = text.match(/@@OMNITUX_BEGIN@@\r?\n([\s\S]*?)@@OMNITUX_END@@/)
  return m ? m[1] : null
}

export function familyOf(id: string, idLike: string, kind: string): IsoInfo['family'] {
  const t = `${id} ${idLike}`.toLowerCase()
  if (/\b(arch|manjaro|endeavouros|cachyos|garuda|artix)\b/.test(t) || kind === 'arch' || kind === 'miso') return 'arch'
  if (/\b(debian|ubuntu|mx|antix)\b/.test(t) || kind === 'casper' || kind === 'debian-live' || kind === 'antix') return 'debian'
  if (/\b(fedora|rhel|centos|rocky|almalinux|nobara|ultramarine)\b/.test(t)) return 'fedora'
  if (/\b(suse|opensuse|opensuse-tumbleweed|opensuse-leap|sles)\b/.test(t)) return 'suse'
  if (/\bvoid\b/.test(t)) return 'void'
  if (/\bgentoo\b/.test(t) || kind === 'gentoo') return 'gentoo'
  return 'other'
}

/** Kompresje squashfs, ktore jadro WSL montuje samo. Inne (np. zstd) montujemy przez squashfuse. */
const KERNEL_SQUASHFS = ['xz', 'gzip', 'lzo', 'lz4']

export const specs = (l: IsoLayout) =>
  l.layers.map((e, i) => `${e.offset}:${e.size}:${e.fs === 'squashfs' && !KERNEL_SQUASHFS.includes(l.compression[i]) ? 'squashfuse' : e.fs}`)

/** Ile odczytow ISO trwa teraz w pomocniku (nie wolno go wtedy zatrzymac). */
let helperUsers = 0
const detected = new Map<string, { info: IsoInfo; layout: IsoLayout }>()

/** Uklad ISO (czytany w Windows) i dane systemu (os-release z zamontowanych warstw w pomocniku). */
export async function detect(iso: string, out: Out = () => {}): Promise<{ info: IsoInfo; layout: IsoLayout }> {
  if (!existsSync(iso)) throw new Error(tr('Nie ma takiego pliku ISO.'))
  // Ten sam plik (sciezka, rozmiar, data) odczytany juz po wyborze: nie analizujemy go drugi raz przy instalacji.
  const st = await stat(iso)
  const key = `${iso}|${st.size}|${st.mtimeMs}`
  const known = detected.get(key)
  if (known) {
    await ensureHelper(out)
    out(tr('Znaleziono: {0}, ok. {1} GB po rozpakowaniu\n', known.info.name, (known.info.sizeKb / 1048576).toFixed(1)))
    return known
  }
  out(tr('Czytam układ ISO…\n'))
  const layout = await readLayout(iso)
  out(`${layout.label || 'ISO'}\nWarstwy systemu: ${layout.layers.map((l) => l.name).join(', ')} (${layout.compression.join(', ')})\n`)
  await ensureHelper(out)
  out(tr('Odczytuję system z ISO…\n'))
  helperUsers++
  const r = await exec('wsl.exe', wslRoot(HELPER, DETECT, [iso, '-', ...specs(layout)])).finally(() => helperUsers--)
  const body = between(r.text)
  if (r.code !== 0 || !body) throw new Error(r.text.trim().split(/\r?\n/).slice(-3).join('\n') || tr('Nie udało się odczytać ISO.'))
  const kv = new Map(body.split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]))
  const g = (k: string) => kv.get(k) ?? ''
  const info: IsoInfo = {
    kind: layout.kind,
    label: layout.label,
    layers: layout.layers.map((l) => l.name),
    compression: layout.compression,
    id: g('id'),
    idLike: g('idLike'),
    name: g('name') || g('id') || 'Linux',
    version: g('version'),
    sizeKb: Number(g('sizeKb')) || 0,
    family: familyOf(g('id'), g('idLike'), layout.kind)
  }
  out(tr('Znaleziono: {0}, ok. {1} GB po rozpakowaniu\n', info.name, (info.sizeKb / 1048576).toFixed(1)))
  detected.set(key, { info, layout })
  return { info, layout }
}

export function validateOptions(o: IsoInstallOptions) {
  // Domyslne haslo z Ustawien nie trafia do okna: okno prosi o nie znacznikiem, a odszyfrowuje je proces glowny.
  if (o.savedPassword && !o.password) o.password = savedPassword()
  if (!NAME_RE.test(o.name)) throw new Error(tr('Nazwa dystrybucji: tylko litery, cyfry, kropka, „-” i „_”.'))
  if (o.name === HELPER) throw new Error(tr('Ta nazwa jest zarezerwowana.'))
  if (!USER_RE.test(o.user) || o.user === 'root') throw new Error(tr('Nieprawidłowa nazwa użytkownika.'))
  if (!HOST_RE.test(o.hostname)) throw new Error(tr('Nazwa komputera: litery, cyfry i „-”, do 63 znaków.'))
  if (!o.password || /[\r\n:]/.test(o.password)) throw new Error(tr('Podaj hasło (bez dwukropka i nowej linii).'))
  if (!o.folder) throw new Error(tr('Wybierz folder instalacji.'))
  if (!existsSync(o.iso)) throw new Error(tr('Nie ma takiego pliku ISO.'))
}


/**
 * Szybkie rozpakowanie: WSL tworzy dystrybucje z malenkiego systemu startowego, jej dysk udostepniamy pomocnikowi
 * w /mnt/wsl (wspolnym dla wszystkich dystrybucji), a unsquashfs zapisuje tam system wszystkimi rdzeniami naraz.
 * Stara droga (jeden strumien tar do "wsl --import") zostaje jako zapasowa.
 */
async function fastExtract(o: IsoInstallOptions, info: IsoInfo, layout: IsoLayout, id: number, onLog: Out, out: Out, ctl: { child: ChildProcess | null }): Promise<void> {
  const seed = join(o.folder, `${o.name}-start.tar`)
  const share = `/mnt/wsl/omnitux-${process.pid}-${id}`
  let keeper: ChildProcess | null = null
  try {
    const clean = (v: string) => v.replace(/["\\$`\r\n]/g, '')
    const s = await exec('wsl.exe', wslRoot(HELPER, SEED, [seed, clean(info.id || 'linux'), clean(info.name)]), out, undefined, ctl)
    if (s.code !== 0) throw new Error('seed: ' + s.text.trim().slice(-300))
    if (isCancelled(id)) throw new Error(tr('Anulowano.'))
    const imp = await exec('wsl.exe', ['--import', o.name, o.folder, seed, '--version', '2'], out, undefined, ctl)
    if (imp.code !== 0) throw new Error('import: ' + imp.text.trim().slice(-300))
    await rm(seed, { force: true })
    // Ten proces trzyma nowa dystrybucje wlaczona, dopoki na jej dysk trafia system.
    keeper = spawn('wsl.exe', wslRoot(o.name, SHARE_ROOT, [share]), { windowsHide: true, env: ENV })
    const k = keeper
    await new Promise<void>((resolve, reject) => {
      let text = ''
      const t = setTimeout(() => reject(new Error('share: ' + text.slice(-300))), 60000)
      const on = (d: Buffer) => {
        text += String(d).replace(/\0/g, '')
        if (text.includes('@@SHARED')) {
          clearTimeout(t)
          resolve()
        }
      }
      k.stdout!.on('data', on)
      k.stderr!.on('data', on)
      k.on('error', (e) => { clearTimeout(t); reject(e) })
      k.on('close', () => { clearTimeout(t); reject(new Error('share: ' + text.trim().slice(-300))) })
    })
    if (isCancelled(id)) throw new Error(tr('Anulowano.'))
    const x = await exec('wsl.exe', wrapLinux(wslRoot(HELPER, EXTRACT, [o.iso, share, ...specs(layout)]), `iso-${id}`), onLog, undefined, ctl)
    if (x.code !== 0 || !x.text.includes('@@EXTRACTED')) throw new Error('extract: ' + x.text.replace(/@@P \d+\r?\n/g, '').trim().slice(-400))
  } finally {
    keeper?.kill()
    await rm(seed, { force: true }).catch(() => {})
    await exec('wsl.exe', ['--terminate', o.name])
  }
}

interface Step {
  label: string
  run(out: Out): Promise<void>
}

/**
 * Pelna instalacja: pomocnik, rozpakowanie systemu z ISO do tar, wsl --import, konfiguracja konta i WSL.
 * Zdarzenia: job:output, job:step (indeks, stan), job:progress (KB zrobione, KB razem), job:done.
 */
export function install(sender: WebContents, o: IsoInstallOptions): number {
  validateOptions(o)
  const id = nextJobId()
  const ctl: { child: ChildProcess | null; child2?: ChildProcess | null } = { child: null }
  // eslint-disable-next-line prefer-const
  let send: (ch: string, ...a: unknown[]) => void = () => {}
  const out: Out = (s) => send('job:output', s)
  const run = (file: string, args: string[], o2?: Out, stdin?: string) => exec(file, args, o2, stdin, ctl)
  const tarPath = join(o.folder, `${o.name}-rootfs.tar`)
  let info: IsoInfo | null = null
  let layout: IsoLayout | null = null
  // Nowe WSL (ze Sklepu, ma "wsl --version") przyjmuje tar ze stdin: wtedy bez pliku tymczasowego.
  let stream = false
  // Dystrybucja o tej nazwie zostala utworzona przez nas (przy bledzie albo anulowaniu wolno ja usunac).
  let created = false
  let imported = false
  const timings: number[] = []

  const steps: Step[] = [
    {
      label: tr('Pomocnik i odczyt ISO'),
      run: async (out) => {
        if ((await distroNames()).includes(o.name)) throw new Error(tr('Dystrybucja „{0}” już istnieje.', o.name))
        if (existsSync(join(o.folder, 'ext4.vhdx'))) throw new Error(tr('W tym folderze jest już dysk ext4.vhdx innej dystrybucji. Wybierz inny folder.'))
        ;({ info, layout } = await detect(o.iso, out))
        await mkdir(o.folder, { recursive: true })
        const fs = await statfs(o.folder)
        const free = Number(fs.bavail) * Number(fs.bsize)
        stream = (await exec('wsl.exe', ['--version'])).code === 0
        const need = info.sizeKb * 1024 * 1.3
        out(tr('Rozmiar systemu: {0} GB, wolne miejsce: {1} GB\n', (info.sizeKb / 1048576).toFixed(1), (free / 1073741824).toFixed(1)))
        if (need > free) throw new Error(tr('Za mało miejsca. Potrzeba ok. {0} GB.', (need / 1073741824).toFixed(1)))
      }
    },
    {
      label: tr('Rozpakowanie systemu z ISO'),
      run: async (out) => {
        const total = info?.sizeKb ?? 0
        let buf = ''
        // stderr pomocnika: same liczby = bajty z pv, "@@P n" = stary format, reszta to dziennik.
        const onLog = (s: string) => {
          buf += s
          const lines = buf.split(/\r?\n/)
          buf = lines.pop() ?? ''
          for (const l of lines) {
            const p = l.match(/^(?:@@P )?(\d+)$/)
            if (p) send('job:progress', Math.round(Number(p[1]) / 1024), total)
            else if (l.trim() && !l.startsWith('@@') && !/listxattr/.test(l)) out(l + '\n')
          }
        }
        created = true
        try {
          if (process.env.OMNITUX_NO_FAST) throw new Error('OMNITUX_NO_FAST')
          await fastExtract(o, info!, layout!, id, onLog, out, ctl)
          imported = true
          send('job:progress', total, total)
          return
        } catch (e) {
          if (isCancelled(id)) throw e
          // Zapasowa droga: usuwamy niedokonczona dystrybucje i rozpakowujemy jednym strumieniem.
          log('iso-install', id, 'szybkie rozpakowanie nie wyszlo', String(e))
          out(tr('Szybkie rozpakowanie nie wyszło, używam wolniejszej metody. ({0})\n', e instanceof Error ? e.message : String(e)))
          if ((await distroNames()).includes(o.name)) await exec('wsl.exe', ['--unregister', o.name])
          await mkdir(o.folder, { recursive: true })
        }
        if (stream) {
          // Bez pliku tymczasowego: tar z pomocnika idzie potokiem prosto do "wsl --import ... -".
          out(tr('Rozpakowuję prosto do WSL (bez pliku tymczasowego na dysku Windows).\n'))
          const r = await pipeImport(wslRoot(HELPER, BUILD, [o.iso, '-', ...specs(layout!)]), ['--import', o.name, o.folder, '-', '--version', '2'], onLog, out, ctl)
          if (r.code !== 0) {
            if ((await distroNames()).includes(o.name)) await exec('wsl.exe', ['--unregister', o.name])
            throw new Error(r.error || tr('Rozpakowanie nie powiodło się (szczegóły w dzienniku).'))
          }
        } else {
          const r = await run('wsl.exe', wslRoot(HELPER, BUILD, [o.iso, tarPath, ...specs(layout!)]), onLog)
          if (r.code !== 0) throw new Error(tr('Rozpakowanie nie powiodło się (szczegóły w dzienniku).'))
        }
        send('job:progress', total, total)
      }
    },
    {
      label: tr('Import do WSL'),
      run: async (out) => {
        if (stream || imported) {
          if (!(await distroNames()).includes(o.name)) throw new Error(tr('wsl --import nie powiódł się.'))
          out(tr('Zaimportowano razem z rozpakowaniem.\n'))
          return
        }
        const r = await run('wsl.exe', ['--import', o.name, o.folder, tarPath, '--version', '2'], out)
        if (r.code !== 0) throw new Error(tr('wsl --import nie powiódł się.'))
      }
    },
    {
      label: tr('Konto, systemd i nazwa komputera'),
      run: async (out) => {
        const r = await run('wsl.exe', wslRoot(o.name, CONFIGURE, [o.user, o.hostname, o.systemd ? '1' : '0']), out, o.password + '\n')
        if (r.code !== 0) throw new Error(tr('Konfiguracja nowej dystrybucji nie powiodła się.'))
        await run('wsl.exe', ['--terminate', o.name])
      }
    },
    {
      label: tr('Sprzątanie i pierwszy start'),
      run: async (out) => {
        await rm(tarPath, { force: true })
        if (!helperUsers) await run('wsl.exe', ['--terminate', HELPER])
        const names = await distroNames()
        const r0 = await run('wsl.exe', ['--list', '--verbose'])
        const helperIsDefault = r0.text.split(/\r?\n/).some((l) => l.trim().startsWith('*') && l.includes(HELPER))
        if (o.makeDefault || helperIsDefault) {
          await run('wsl.exe', ['--set-default', o.name], out)
          out(tr('Ustawiono „{0}” jako domyślną.\n', o.name))
        }
        if (!names.includes(o.name)) throw new Error(tr('Nowej dystrybucji nie ma na liście WSL.'))
        out(tr('Pierwszy start (sprawdzenie)…\n'))
        const r = await run('wsl.exe', ['-d', o.name, '--exec', 'sh', '-c', 'echo "Użytkownik: $(id -un)"; . /etc/os-release; echo "System: $PRETTY_NAME"'], out)
        if (r.code !== 0) out(tr('Uwaga: pierwszy start zwrócił błąd. Spróbuj otworzyć terminal dystrybucji.\n'))
      }
    }
  ]

  send = taskSender(
    sender,
    id,
    {
      kind: 'iso-install',
      title: tr('Instalacja {0}', o.name),
      bytesStep: [1, 4, 86],
      unit: 1024,
      cancel: async () => {
        // Rozpakowanie dziala w pomocniku: konczymy jego grupe procesow, a gdy nikt inny go nie uzywa, takze pomocnika.
        await killLinux(HELPER, `iso-${id}`)
        ctl.child?.kill()
        ctl.child2?.kill()
        if (!helperUsers) await exec('wsl.exe', ['--terminate', HELPER])
      }
    },
    steps.map((s) => s.label)
  )

  ;(async () => {
    let failed = false
    for (let i = 0; i < steps.length; i++) {
      out(`\n>>> [${i + 1}/${steps.length}] ${steps[i].label}\n`)
      send('job:step', i, 'running')
      const t0 = Date.now()
      try {
        if (isCancelled(id)) throw new Error(tr('Anulowano.'))
        await steps[i].run(out)
        if (isCancelled(id)) throw new Error(tr('Anulowano.'))
        timings[i] = Date.now() - t0
        out(tr('Czas kroku: {0} s\n', (timings[i] / 1000).toFixed(1)))
        send('job:step', i, 'ok')
      } catch (e) {
        failed = true
        const cancelled = isCancelled(id)
        const msg = cancelled ? tr('Anulowano.') : e instanceof Error ? e.message : String(e)
        // Po anulowaniu albo bledzie rozpakowania usuwamy niedokonczona, nowa dystrybucje.
        if (created && (cancelled || i <= 3) && (await distroNames()).includes(o.name)) {
          out(tr('Usuwam niedokończoną dystrybucję {0}…\n', o.name))
          await exec('wsl.exe', ['--unregister', o.name])
        }
        log('iso-install', id, 'step', i, msg)
        out(`!!! ${msg}\n`)
        send('job:step', i, 'error')
        for (let j = i + 1; j < steps.length; j++) send('job:step', j, 'skipped')
        await rm(tarPath, { force: true }).catch(() => {})
        send('job:done', { ok: false, error: msg })
        break
      }
    }
    if (!failed) {
      out(tr('\nGotowe. Dystrybucja „{0}” jest zainstalowana.\n', o.name))
      out(tr('Łączny czas: {0} s\n', (timings.reduce((a, b) => a + b, 0) / 1000).toFixed(1)))
      send('job:done', { ok: true, timings })
    }
  })()
  return id
}

/** Wykrycie jako zadanie z dziennikiem (pierwsze uruchomienie pobiera pomocnika). */
export function detectJob(sender: WebContents, iso: string): number {
  const id = nextJobId()
  const send = (ch: string, ...a: unknown[]) => !sender.isDestroyed() && sender.send(ch, id, ...a)
  detect(iso, (s) => send('job:output', s))
    .then(({ info }) => send('job:done', { ok: true, info }))
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e)
      send('job:output', `!!! ${msg}\n`)
      send('job:done', { ok: false, error: msg })
    })
  return id
}
