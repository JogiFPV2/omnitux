/**
 * Most CLI: narzedzia zainstalowane w WSL (claude, codex, gemini...) widoczne w Windows.
 *
 * Dla kazdego udostepnionego polecenia tworzymy plik <nazwa>.cmd w %LOCALAPPDATA%\OMNITUX\bin,
 * a ten folder dodajemy do PATH uzytkownika. Plik .cmd uruchamia polecenie w WSL
 * w biezacym folderze Windows (wsl --cd tlumaczy C:\... na /mnt/c/...).
 */
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CliBridgeState, CliTool } from '../shared/types'
import { tr } from './i18n'

const DISTRO_RE = /^[A-Za-z0-9._-]+$/
const CMD_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/

/** Znane narzedzia AI i deweloperskie, ktore szukamy w dystrybucji. */
export const KNOWN_TOOLS = [
  'claude', 'codex', 'gemini', 'qwen', 'aider', 'opencode', 'cursor-agent', 'amp', 'goose', 'crush', 'copilot', 'droid', 'kiro',
  'gh', 'glab', 'supabase', 'vercel', 'netlify', 'wrangler', 'firebase', 'flyctl', 'railway', 'docker', 'kubectl', 'helm', 'terraform'
]

export const binDir = () => join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'OMNITUX', 'bin')
const configFile = () => join(app.getPath('userData'), 'cli-bridge.json')

function run(file: string, args: string[], timeoutMs = 60000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, env: { ...process.env, WSL_UTF8: '1' }, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? 1 : 0, stdout: String(stdout ?? '').replace(/\0/g, ''), stderr: String(stderr ?? '').replace(/\0/g, '') })
    })
  })
}

function readConfig(): Record<string, { distro: string; path: string }> {
  try {
    return JSON.parse(readFileSync(configFile(), 'utf8'))
  } catch {
    return {}
  }
}
async function writeConfig(c: Record<string, { distro: string; path: string }>) {
  await writeFile(configFile(), JSON.stringify(c, null, 2))
}

/** Szuka polecen w dystrybucji. Interaktywny bash laduje .bashrc, wiec widac tez narzedzia z nvm. */
export async function detect(distro: string, extra: string[] = []): Promise<CliTool[]> {
  if (!DISTRO_RE.test(distro)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
  const names = [...new Set([...KNOWN_TOOLS, ...extra.filter((e) => CMD_RE.test(e))])]
  const script = `echo @@B@@; for c in ${names.join(' ')}; do p=$(command -v "$c" 2>/dev/null) && case "$p" in /mnt/*) ;; /*) printf '%s\\t%s\\n' "$c" "$p";; esac; done; echo @@E@@`
  const res = await run('wsl.exe', ['-d', distro, '--exec', 'bash', '-ic', script])
  const m = res.stdout.match(/@@B@@\r?\n([\s\S]*?)@@E@@/)
  if (!m) throw new Error((res.stderr || res.stdout).trim() || tr('Nie udało się sprawdzić dystrybucji.'))
  const cfg = readConfig()
  return m[1]
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      const [name, path] = l.split('\t')
      return { name, path, distro, shared: cfg[name]?.distro === distro, sharedFrom: cfg[name]?.distro ?? null, windowsConflict: false }
    })
}

function shimText(name: string, distro: string) {
  // %CD%\. omija problem z koncowym "\" (np. C:\) przed cudzyslowem.
  // bash -ic laduje .bashrc (nvm itp.), "$@" przekazuje argumenty bez zmian.
  return [
    '@echo off',
    `rem OMNITUX: ${name} z WSL (${distro}). Usun przez aplikacje OMNITUX.`,
    `wsl.exe -d ${distro} --cd "%CD%\\." --exec bash -ic '${name} "$@"' ${name} %*`,
    ''
  ].join('\r\n')
}

export async function share(name: string, distro: string) {
  if (!CMD_RE.test(name) || !DISTRO_RE.test(distro)) throw new Error(tr('Nieprawidłowa nazwa.'))
  await mkdir(binDir(), { recursive: true })
  await writeFile(join(binDir(), `${name}.cmd`), shimText(name, distro))
  const cfg = readConfig()
  cfg[name] = { distro, path: name }
  await writeConfig(cfg)
}

export async function unshare(name: string) {
  if (!CMD_RE.test(name)) throw new Error(tr('Nieprawidłowa nazwa.'))
  await rm(join(binDir(), `${name}.cmd`), { force: true })
  const cfg = readConfig()
  delete cfg[name]
  await writeConfig(cfg)
}

async function userPath(): Promise<string> {
  const res = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetEnvironmentVariable('Path','User')"])
  return res.stdout.trim()
}

export async function state(): Promise<CliBridgeState> {
  const dir = binDir()
  const p = process.platform === 'win32' ? await userPath() : ''
  const inPath = p.split(';').some((x) => x.trim().replace(/\\$/, '').toLowerCase() === dir.toLowerCase())
  let shims: { name: string; distro: string }[] = []
  if (existsSync(dir)) {
    const cfg = readConfig()
    shims = (await readdir(dir)).filter((f) => f.endsWith('.cmd')).map((f) => {
      const name = f.slice(0, -4)
      return { name, distro: cfg[name]?.distro ?? '?' }
    })
  }
  return { binDir: dir, inPath, shims }
}

/** Dodaje folder ze skrotami do PATH uzytkownika (bez uprawnien administratora, na stale). */
export async function addToPath() {
  const dir = binDir().replace(/'/g, "''")
  const script = `$d='${dir}'; $p=[Environment]::GetEnvironmentVariable('Path','User'); if (-not $p) { $p='' }; if (-not (($p -split ';') -contains $d)) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $d).TrimStart(';'), 'User') }`
  const res = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
  if (res.code !== 0) throw new Error(res.stderr.trim() || tr('Nie udało się zmienić PATH.'))
}

/** Sprawdza, czy w Windows jest juz natywne polecenie o tej nazwie (np. gh.exe). */
export async function windowsHas(names: string[]): Promise<string[]> {
  if (process.platform !== 'win32' || names.length === 0) return []
  const res = await run('where.exe', names)
  const dir = binDir().toLowerCase()
  return names.filter((n) =>
    res.stdout
      .split(/\r?\n/)
      .some((l) => l.toLowerCase().includes(`\\${n.toLowerCase()}.`) && !l.toLowerCase().startsWith(dir))
  )
}
