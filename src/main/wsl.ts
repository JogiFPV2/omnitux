import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rm, stat, statfs } from 'node:fs/promises'
import { join, posix } from 'node:path'
import os from 'node:os'
import type { WslDistro, WslFileEntry, OpResult } from '../shared/types'
import { tr } from './i18n'
import { nextJobId } from './gui'
import { isCancelled, listTasks, taskBegin, taskBytes, taskEnd, taskUpdate, type TaskMeta } from './tasks'

const ENV = { ...process.env, WSL_UTF8: '1' }

function run(file: string, args: string[], timeoutMs = 20000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, env: ENV, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : 1) : 0
      // Starsze wersje WSL ignoruja WSL_UTF8 i pisza w UTF-16, stad usuwanie znakow \0.
      resolve({ code, stdout: String(stdout ?? '').replace(/\0/g, ''), stderr: String(stderr ?? '').replace(/\0/g, '') })
    })
  })
}

/** Dlugie operacje (eksport, import) bez limitu czasu. */
function runLong(file: string, args: string[], ctl?: { child: ChildProcess | null }): Promise<OpResult> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { windowsHide: true, env: ENV })
    if (ctl) ctl.child = child
    let out = ''
    child.stdout.on('data', (d) => (out += String(d).replace(/\0/g, '')))
    child.stderr.on('data', (d) => (out += String(d).replace(/\0/g, '')))
    child.on('error', (err) => resolve({ ok: false, error: err.message }))
    child.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: out.trim() || tr('Kod wyjścia {0}', code) }))
  })
}

/** Dluga operacja jako zadanie w centrum zadan (pasek, opis, anulowanie). */
async function longTask(meta: Omit<TaskMeta, 'cancel'>, work: (id: number, ctl: { child: ChildProcess | null }) => Promise<OpResult>, cancellable = true): Promise<OpResult> {
  const id = nextJobId()
  const ctl: { child: ChildProcess | null } = { child: null }
  taskBegin(id, { ...meta, cancel: cancellable ? () => void ctl.child?.kill() : undefined })
  let res: OpResult
  try {
    res = await work(id, ctl)
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (isCancelled(id)) res = { ok: false, error: tr('Anulowano.') }
  taskEnd(id, res.ok, res.ok ? undefined : res.error)
  return res
}

/** Co sekunde pokazuje, ile zapisano do pliku (eksport). */
function watchFile(id: number, file: string) {
  let last = 0
  let lastT = Date.now()
  const t = setInterval(async () => {
    const size = await stat(file).then((s) => s.size).catch(() => 0)
    const now = Date.now()
    const speed = ((size - last) * 1000) / Math.max(1, now - lastT)
    last = size
    lastT = now
    taskUpdate(id, { detail: tr('zapisano {0}', size >= 1073741824 ? `${(size / 1073741824).toFixed(1)} GB` : `${Math.round(size / 1048576)} MB`), speed: speed > 0 ? speed : undefined })
  }, 1000)
  return () => clearInterval(t)
}

function fail(res: { stdout: string; stderr: string }, fallback: string): OpResult {
  return { ok: false, error: (res.stderr || res.stdout).trim() || fallback }
}

const NAME_RE = /^[A-Za-z0-9._-]+$/
function checkName(name: string) {
  if (!NAME_RE.test(name)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
}

interface RegInfo {
  basePath?: string
  version?: number
  defaultUid?: number
}

/** Dodatkowe dane z rejestru: folder z dyskiem ext4.vhdx i wersja WSL. */
async function readRegistry(): Promise<Map<string, RegInfo>> {
  const map = new Map<string, RegInfo>()
  const res = await run('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s'])
  if (res.code !== 0) return map
  let current: RegInfo = {}
  let name: string | null = null
  const flush = () => {
    if (name) map.set(name, current)
    current = {}
    name = null
  }
  for (const line of res.stdout.split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) {
      flush()
      continue
    }
    const m = line.trim().match(/^(\S+)\s+REG_\w+\s+(.*)$/)
    if (!m) continue
    const [, key, value] = m
    if (key === 'DistributionName') name = value.trim()
    else if (key === 'BasePath') current.basePath = value.trim().replace(/^\\\\\?\\/, '')
    else if (key === 'Version') current.version = parseInt(value, 16)
    else if (key === 'DefaultUid') current.defaultUid = parseInt(value, 16)
  }
  flush()
  return map
}

export async function listDistros(): Promise<{ ok: true; distros: WslDistro[] } | { ok: false; error: string }> {
  if (process.platform !== 'win32') return { ok: false, error: tr('WSL jest dostępny tylko w systemie Windows.') }
  const res = await run('wsl.exe', ['--list', '--verbose'])
  const text = res.stdout
  if (res.code !== 0) {
    // Brak dystrybucji to tez kod bledu, ale nie jest to blad dla uzytkownika.
    if (/no installed distributions|nie ma zainstalowanych/i.test(text + res.stderr)) return { ok: true, distros: [] }
    return fail(res, tr('Nie udało się odczytać listy dystrybucji WSL.')) as { ok: false; error: string }
  }
  const reg = await readRegistry()
  const lines = text.split(/\r?\n/).slice(1).filter((l) => l.trim())
  const distros: WslDistro[] = []
  for (const line of lines) {
    const isDefault = line.trimStart().startsWith('*')
    const parts = line.replace('*', ' ').trim().split(/\s+/)
    if (parts.length < 3) continue
    const version = Number(parts[parts.length - 1])
    const state = parts[parts.length - 2]
    const name = parts.slice(0, parts.length - 2).join(' ')
    // Ukryty pomocnik instalatora ISO nie jest pokazywany jako zwykla dystrybucja.
    if (name === 'omnitux-helper') continue
    const info = reg.get(name) ?? {}
    let diskBytes: number | null = null
    if (info.basePath) {
      for (const file of ['ext4.vhdx', 'rootfs']) {
        try {
          const s = await stat(join(info.basePath, file))
          if (s.isFile()) diskBytes = s.size
          break
        } catch {
          /* brak pliku */
        }
      }
    }
    distros.push({
      name,
      isDefault,
      running: /running|uruchomion/i.test(state),
      state,
      version: Number.isFinite(version) ? version : (info.version ?? 2),
      basePath: info.basePath ?? null,
      diskBytes
    })
  }
  return { ok: true, distros }
}

export async function distroOsInfo(name: string): Promise<{ ok: true; prettyName: string | null; kernel: string | null; user: string | null } | { ok: false; error: string }> {
  checkName(name)
  const res = await run('wsl.exe', ['-d', name, '--exec', 'sh', '-c', '. /etc/os-release 2>/dev/null; echo "$PRETTY_NAME"; uname -r; whoami'], 30000)
  if (res.code !== 0) return fail(res, tr('Nie udało się odczytać informacji.')) as { ok: false; error: string }
  const [prettyName, kernel, user] = res.stdout.split(/\r?\n/)
  return { ok: true, prettyName: prettyName || null, kernel: kernel || null, user: user || null }
}

export function openTerminal(name: string): OpResult {
  checkName(name)
  const wt = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps', 'wt.exe')
  try {
    if (existsSync(wt)) spawn(wt, ['wsl.exe', '-d', name, '--cd', '~'], { detached: true, stdio: 'ignore' }).unref()
    else spawn('cmd.exe', ['/c', 'start', '""', 'wsl.exe', '-d', name, '--cd', '~'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Uruchamia dystrybucje w tle bez okna. WSL wylacza bezczynna dystrybucje po kilku sekundach,
 * wiec trzymamy w niej "sleep" az do Zatrzymaj (wsl --terminate konczy tez ten proces).
 */
export async function startDistro(name: string): Promise<OpResult> {
  checkName(name)
  try {
    spawn('wsl.exe', ['-d', name, '--exec', 'sleep', 'infinity'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  // Czekamy, az WSL pokaze dystrybucje jako dzialajaca (najwyzej ok. 20 s).
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500))
    const res = await run('wsl.exe', ['-l', '--running', '-q'])
    if (res.stdout.split(/\r?\n/).some((l) => l.replace(/\0/g, '').trim() === name)) return { ok: true }
  }
  return { ok: false, error: tr('Dystrybucja nie wystartowała w ciągu 20 sekund.') }
}

export async function terminate(name: string): Promise<OpResult> {
  checkName(name)
  const res = await run('wsl.exe', ['--terminate', name])
  return res.code === 0 ? { ok: true } : fail(res, tr('Nie udało się zatrzymać dystrybucji.'))
}

/**
 * Zamyka sesje terminala (powloki z terminalem pts), bez zatrzymywania dystrybucji i pulpitu.
 * Pulpit i uslugi dzialaja bez terminala, wiec zostaja.
 */
export async function closeTerminals(name: string): Promise<OpResult> {
  checkName(name)
  const script = 'ps -eo pid=,tty= | awk \'$2 ~ /^pts\\// {print $1}\' | xargs -r kill -HUP 2>/dev/null; true'
  const res = await run('wsl.exe', ['-d', name, '-u', 'root', '--exec', 'sh', '-c', script])
  return res.code === 0 ? { ok: true } : fail(res, tr('Nie udało się zamknąć terminali.'))
}

export async function shutdownAll(): Promise<OpResult> {
  const res = await run('wsl.exe', ['--shutdown'], 60000)
  return res.code === 0 ? { ok: true } : fail(res, tr('Nie udało się wyłączyć WSL.'))
}

export async function setDefault(name: string): Promise<OpResult> {
  checkName(name)
  const res = await run('wsl.exe', ['--set-default', name])
  return res.code === 0 ? { ok: true } : fail(res, tr('Nie udało się ustawić domyślnej dystrybucji.'))
}

export async function setVersion(name: string, version: 1 | 2): Promise<OpResult> {
  checkName(name)
  // Zmiany wersji nie przerywamy: przerwana konwersja moze uszkodzic dysk dystrybucji.
  return longTask({ kind: 'version', title: tr('Zmiana {0} na WSL {1}', name, version), distro: name }, (_id, ctl) => runLong('wsl.exe', ['--set-version', name, String(version)], ctl), false)
}

async function exportTo(id: number, ctl: { child: ChildProcess | null }, name: string, file: string): Promise<OpResult> {
  const stop = watchFile(id, file)
  try {
    const r = await runLong('wsl.exe', ['--export', name, file], ctl)
    if (!r.ok || isCancelled(id)) await rm(file, { force: true }).catch(() => {})
    return r
  } finally {
    stop()
  }
}

export async function exportDistro(name: string, file: string): Promise<OpResult> {
  checkName(name)
  return longTask({ kind: 'export', title: tr('Eksport {0}', name), distro: name }, (id, ctl) => exportTo(id, ctl, name, file))
}

/** Import; po anulowaniu usuwamy dystrybucje, jesli zdazyla sie zarejestrowac. */
async function importFrom(id: number, ctl: { child: ChildProcess | null }, name: string, folder: string, file: string): Promise<OpResult> {
  await mkdir(folder, { recursive: true })
  taskUpdate(id, { detail: tr('import pliku {0}', file.split(/[\\/]/).pop() ?? file) })
  const r = await runLong('wsl.exe', ['--import', name, folder, file], ctl)
  if (isCancelled(id)) await run('wsl.exe', ['--unregister', name], 120000)
  return r
}

export async function importDistro(name: string, folder: string, file: string): Promise<OpResult> {
  checkName(name)
  return longTask({ kind: 'import', title: tr('Import {0}', name), distro: name }, (id, ctl) => importFrom(id, ctl, name, folder, file))
}

/** Klon = eksport do pliku tymczasowego i import pod nowa nazwa. */
export async function cloneDistro(source: string, target: string, folder: string): Promise<OpResult> {
  checkName(source)
  checkName(target)
  const tmp = join(os.tmpdir(), `omnitux-clone-${Date.now()}.tar`)
  return longTask({ kind: 'clone', title: tr('Klonowanie {0} → {1}', source, target), distro: source }, async (id, ctl) => {
    try {
      taskUpdate(id, { step: tr('Krok 1 z 2 · Eksport') })
      const exp = await exportTo(id, ctl, source, tmp)
      if (!exp.ok || isCancelled(id)) return exp
      taskUpdate(id, { step: tr('Krok 2 z 2 · Import'), speed: undefined })
      return await importFrom(id, ctl, target, folder, tmp)
    } finally {
      await rm(tmp, { force: true })
    }
  })
}

/**
 * Przeniesienie dysku dystrybucji do innego folderu przez samo WSL ("wsl --manage --move").
 * Nie przerywamy tego: WSL kopiuje dysk i dopiero na koncu zmienia wpis.
 */
export async function moveDistro(name: string, folder: string): Promise<OpResult> {
  checkName(name)
  if (!folder) return { ok: false, error: tr('Wybierz folder instalacji.') }
  if (existsSync(join(folder, 'ext4.vhdx'))) return { ok: false, error: tr('W tym folderze jest już dysk ext4.vhdx innej dystrybucji. Wybierz inny folder.') }
  if (listTasks().some((t) => t.state === 'running')) return { ok: false, error: tr('Poczekaj, aż skończą się trwające zadania.') }
  const help = await run('wsl.exe', ['--help'])
  if (!/--move/.test(help.stdout + help.stderr)) return { ok: false, error: tr('Ta wersja WSL nie umie przenosić dystrybucji. Zaktualizuj WSL na stronie Dystrybucje WSL.') }
  const from = (await readRegistry()).get(name)?.basePath
  const size = from ? await stat(join(from, 'ext4.vhdx')).then((s) => s.size).catch(() => 0) : 0
  const other = from?.slice(0, 2).toLowerCase() !== folder.slice(0, 2).toLowerCase()
  await mkdir(folder, { recursive: true })
  if (other && size) {
    const fs = await statfs(folder)
    if (Number(fs.bavail) * Number(fs.bsize) < size * 1.02) return { ok: false, error: tr('Za mało miejsca. Potrzeba ok. {0} GB.', (size / 1073741824).toFixed(1)) }
  }
  return longTask({ kind: 'move', title: tr('Przenoszenie {0}', name), distro: name }, async (id) => {
    // WSL trzyma dyski dystrybucji az do wylaczenia calej maszyny; samo zatrzymanie dystrybucji nie wystarcza (ERROR_SHARING_VIOLATION).
    await run('wsl.exe', ['--shutdown'], 60000)
    const t = setInterval(async () => {
      const done = await stat(join(folder, 'ext4.vhdx')).then((s) => s.size).catch(() => 0)
      if (done && size) taskBytes(id, Math.min(done, size), size)
    }, 1000)
    try {
      for (let i = 1; ; i++) {
        const r = await runLong('wsl.exe', ['--manage', name, '--move', folder])
        if (r.ok || i >= 5 || !/SHARING_VIOLATION/.test(r.error)) return r
        await new Promise((ok) => setTimeout(ok, 2000))
        await run('wsl.exe', ['--shutdown'], 60000)
      }
    } finally {
      clearInterval(t)
    }
  }, false)
}

export async function unregister(name: string): Promise<OpResult> {
  checkName(name)
  const res = await run('wsl.exe', ['--unregister', name], 120000)
  return res.code === 0 ? { ok: true } : fail(res, tr('Nie udało się usunąć dystrybucji.'))
}

// ---------- Pliki ----------

/** Pliki dystrybucji sa widoczne w Windows pod \\wsl$\<nazwa>\ (dziala w Windows 10 i 11). */
export function uncPath(name: string, linuxPath: string) {
  checkName(name)
  const clean = posix.normalize('/' + linuxPath).replace(/\/+$/, '')
  return `\\\\wsl$\\${name}${clean.replace(/\//g, '\\')}`
}

export async function listFiles(name: string, linuxPath: string): Promise<{ ok: true; entries: WslFileEntry[] } | { ok: false; error: string }> {
  try {
    const dir = uncPath(name, linuxPath)
    const items = await readdir(dir, { withFileTypes: true })
    const entries: WslFileEntry[] = await Promise.all(
      items.map(async (d) => {
        let size = 0
        let mtimeMs = 0
        try {
          const s = await stat(join(dir, d.name))
          size = s.size
          mtimeMs = s.mtimeMs
        } catch {
          /* np. zepsute dowiazanie */
        }
        return { name: d.name, isDir: d.isDirectory(), isLink: d.isSymbolicLink(), size, mtimeMs }
      })
    )
    entries.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name))
    return { ok: true, entries }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function copyIn(name: string, linuxDir: string, sources: string[]): Promise<OpResult> {
  try {
    const target = uncPath(name, linuxDir)
    for (const src of sources) {
      const base = src.split(/[\\/]/).pop()!
      await cp(src, join(target, base), { recursive: true, errorOnExist: false, force: true })
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function copyOut(name: string, linuxPaths: string[], targetDir: string): Promise<OpResult> {
  try {
    for (const p of linuxPaths) {
      const base = posix.basename(p)
      await cp(uncPath(name, p), join(targetDir, base), { recursive: true, errorOnExist: false, force: true })
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function makeDir(name: string, linuxPath: string): Promise<OpResult> {
  try {
    await mkdir(uncPath(name, linuxPath))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
