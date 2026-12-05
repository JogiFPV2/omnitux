import { app, type WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import os from 'node:os'
import AdmZip from 'adm-zip'
import type { InstalledPlugin, PluginAction, PluginManifest, PluginScript, PluginView, SettingValues } from '../shared/plugins'
import { nextJobId } from './gui'
import { taskSender } from './tasks'
import { log } from './log'
import { tr } from './i18n'

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/
const KEY_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const DISTRO_RE = /^[A-Za-z0-9._-]+$/

const userDir = () => join(app.getPath('userData'), 'plugins')
const stateFile = () => join(app.getPath('userData'), 'plugins.json')
/** Pluginy wbudowane: w paczce w resources/plugins, w trybie dev w folderze projektu. */
const builtinDir = () => (app.isPackaged ? join(process.resourcesPath, 'plugins') : join(app.getAppPath(), 'plugins'))

interface State {
  [id: string]: { enabled: boolean; values: SettingValues }
}

function readState(): State {
  try {
    return JSON.parse(readFileSync(stateFile(), 'utf8'))
  } catch {
    return {}
  }
}
async function writeState(s: State) {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(stateFile(), JSON.stringify(s, null, 2))
}

// ---------- Walidacja manifestu ----------

function fail(msg: string): never {
  throw new Error(tr('Nieprawidłowy manifest: {0}', msg))
}

function checkScript(s: PluginScript, where: string) {
  if (!['wsl', 'wsl-root', 'powershell'].includes(s.runtime)) fail(tr('{0}: runtime musi być wsl, wsl-root albo powershell', where))
  if (!s.script && !s.file) fail(`${where}: brak script lub file`)
  if (s.file && (s.file.includes('..') || /^[/\\]|^[A-Za-z]:/.test(s.file))) fail(tr('{0}: file musi być ścieżką wewnątrz pluginu', where))
}

function checkAction(a: PluginAction, where: string) {
  if (!a.id || !a.label) fail(`${where}: akcja wymaga id i label`)
  checkScript(a, `${where}.${a.id}`)
}

export function validateManifest(m: unknown): PluginManifest {
  const p = m as PluginManifest
  if (!p || typeof p !== 'object') fail('to nie jest obiekt JSON')
  if (!ID_RE.test(p.id ?? '')) fail(tr('id: małe litery, cyfry, „.”, „-”, „_” (2–64 znaki)'))
  if (!p.name || !p.version) fail('wymagane pola name i version')
  if (!Array.isArray(p.permissions)) fail(tr('permissions musi być tablicą'))
  if (!Array.isArray(p.views)) fail(tr('views musi być tablicą'))
  if (p.locales !== undefined) {
    const ok = p.locales && typeof p.locales === 'object' && Object.values(p.locales).every((d) => d && typeof d === 'object' && Object.values(d).every((t) => typeof t === 'string'))
    if (!ok) fail('locales: { "en": { "tekst": "text" } }')
  }
  for (const s of p.settings ?? []) {
    if (!KEY_RE.test(s.key)) fail(tr('ustawienie „{0}”: klucz tylko z liter, cyfr i _', s.key))
    if (!['text', 'number', 'boolean', 'select', 'password', 'textarea'].includes(s.type)) fail(tr('ustawienie „{0}”: zły typ', s.key))
  }
  const needed = new Set<string>()
  for (const v of p.views) {
    if (!v.id || !v.title || !['distro', 'global'].includes(v.scope)) fail(tr('widok „{0}”: wymagane id, title i scope', v.id))
    if (v.list) {
      checkScript(v.list, `widok ${v.id}.list`)
      needed.add(v.list.runtime)
    }
    if (v.summary) {
      checkScript(v.summary, `widok ${v.id}.summary`)
      needed.add(v.summary.runtime)
    }
    for (const a of [...(v.actions ?? []), ...(v.rowActions ?? [])]) {
      checkAction(a, `widok ${v.id}`)
      needed.add(a.runtime)
    }
  }
  // Plugin musi zadeklarowac uprawnienia do wszystkiego, czego uzywa.
  const perm = (r: string) => (r === 'powershell' ? 'windows' : r)
  for (const r of needed) if (!p.permissions.includes(perm(r) as never)) fail(tr('brak uprawnienia „{0}” w permissions', perm(r)))
  return p
}

// ---------- Lista ----------

function loadDir(dir: string, source: 'builtin' | 'user', state: State, out: Map<string, InstalledPlugin>) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const pdir = join(dir, name)
    const mf = join(pdir, 'manifest.json')
    if (!existsSync(mf)) continue
    try {
      const manifest = validateManifest(JSON.parse(readFileSync(mf, 'utf8')))
      const st = state[manifest.id]
      const defaults: SettingValues = {}
      for (const s of manifest.settings ?? []) if (s.default !== undefined) defaults[s.key] = s.default
      out.set(manifest.id, {
        manifest,
        source,
        dir: pdir,
        // Pluginy wbudowane sa domyslnie wylaczone, zeby nie zasmiecac menu.
        enabled: st?.enabled ?? source === 'user',
        values: { ...defaults, ...(st?.values ?? {}) }
      })
    } catch (err) {
      log('plugin pominięty', pdir, err)
    }
  }
}

export function listPlugins(): InstalledPlugin[] {
  const state = readState()
  const map = new Map<string, InstalledPlugin>()
  loadDir(builtinDir(), 'builtin', state, map)
  loadDir(userDir(), 'user', state, map) // pluginy uzytkownika nadpisuja wbudowane o tym samym id
  return [...map.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
}

function getPlugin(id: string) {
  const p = listPlugins().find((x) => x.manifest.id === id)
  if (!p) throw new Error(tr('Nie znaleziono pluginu.'))
  return p
}

export async function setEnabled(id: string, enabled: boolean) {
  const s = readState()
  s[id] = { enabled, values: s[id]?.values ?? {} }
  await writeState(s)
}

export async function saveSettings(id: string, values: SettingValues) {
  const p = getPlugin(id)
  const clean: SettingValues = {}
  for (const def of p.manifest.settings ?? []) if (def.key in values) clean[def.key] = values[def.key]
  const s = readState()
  s[id] = { enabled: s[id]?.enabled ?? p.enabled, values: clean }
  await writeState(s)
}

export async function resetSettings(id: string) {
  const s = readState()
  if (s[id]) s[id].values = {}
  await writeState(s)
}

// ---------- Import / eksport ZIP ----------

const pending = new Map<string, { dir: string; manifest: PluginManifest }>()

export async function inspectZip(zipPath: string) {
  const zip = new AdmZip(zipPath)
  const entries = zip.getEntries()
  if (entries.length > 2000) throw new Error(tr('Za dużo plików w archiwum.'))
  // Ochrona przed "bomba zip": plugin to skrypty, wiec 50 MB po rozpakowaniu w zupelnosci wystarcza.
  const total = entries.reduce((n, e) => n + (e.header.size || 0), 0)
  if (total > 50 * 1024 * 1024) throw new Error(tr('Archiwum po rozpakowaniu jest za duże (ponad 50 MB).'))
  // Manifest moze byc w katalogu glownym albo w jednym folderze (typowe pakowanie folderu).
  const mfEntry = entries.find((e) => /^([^/]+\/)?manifest\.json$/.test(e.entryName))
  if (!mfEntry) throw new Error(tr('W archiwum nie ma pliku manifest.json.'))
  const prefix = mfEntry.entryName.slice(0, -'manifest.json'.length)
  const manifest = validateManifest(JSON.parse(mfEntry.getData().toString('utf8')))
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  const dir = join(os.tmpdir(), `omnitux-plugin-${token}`)
  const root = resolve(dir) + sep
  const files: string[] = []
  for (const e of entries) {
    if (e.isDirectory || !e.entryName.startsWith(prefix)) continue
    const rel = e.entryName.slice(prefix.length)
    const target = resolve(dir, rel)
    // Ochrona przed "zip slip": plik nie moze wyjsc poza folder pluginu.
    if (!target.startsWith(root)) throw new Error(tr('Niebezpieczna ścieżka w archiwum: {0}', e.entryName))
    await mkdir(resolve(target, '..'), { recursive: true })
    await writeFile(target, e.getData())
    files.push(rel)
  }
  pending.set(token, { dir, manifest })
  return { token, manifest, files }
}

export async function installPending(token: string) {
  const p = pending.get(token)
  if (!p) throw new Error(tr('Import wygasł. Wybierz plik ponownie.'))
  const target = join(userDir(), p.manifest.id)
  await rm(target, { recursive: true, force: true })
  await mkdir(userDir(), { recursive: true })
  await cp(p.dir, target, { recursive: true })
  await rm(p.dir, { recursive: true, force: true })
  pending.delete(token)
  const s = readState()
  s[p.manifest.id] = { enabled: true, values: s[p.manifest.id]?.values ?? {} }
  await writeState(s)
}

export async function uninstall(id: string) {
  const p = getPlugin(id)
  if (p.source !== 'user') throw new Error(tr('Pluginu wbudowanego nie można usunąć, możesz go wyłączyć.'))
  await rm(p.dir, { recursive: true, force: true })
}

export function exportZip(id: string, file: string) {
  const p = getPlugin(id)
  const zip = new AdmZip()
  zip.addLocalFolder(p.dir)
  zip.writeZip(file)
}

// ---------- Uruchamianie skryptow ----------

function buildEnv(plugin: InstalledPlugin, distro: string | null, row: Record<string, unknown> | null, input: string | null, viewId = '', actionId = '') {
  const vars: Record<string, string> = { OMNITUX_PLUGIN_DIR: plugin.dir, OMNITUX_VIEW: viewId, OMNITUX_ACTION: actionId }
  if (distro) vars.OMNITUX_DISTRO = distro
  for (const [k, v] of Object.entries(plugin.values)) vars[`OMNITUX_SET_${k.toUpperCase()}`] = String(v)
  for (const [k, v] of Object.entries(row ?? {})) if (KEY_RE.test(k)) vars[`OMNITUX_ROW_${k.toUpperCase()}`] = String(v ?? '')
  if (input !== null) vars.OMNITUX_INPUT = input
  // WSLENV przekazuje zmienne z Windows do Linuksa; /p tlumaczy sciezki na /mnt/...
  const wslenv = Object.keys(vars).map((k) => (k === 'OMNITUX_PLUGIN_DIR' ? `${k}/p` : k))
  return { ...process.env, ...vars, WSL_UTF8: '1', WSLENV: [process.env.WSLENV, ...wslenv].filter(Boolean).join(':') }
}

async function scriptText(plugin: InstalledPlugin, s: PluginScript) {
  if (s.script) return s.script
  const full = resolve(plugin.dir, s.file!)
  if (!full.startsWith(resolve(plugin.dir) + sep)) throw new Error(tr('Plik skryptu poza folderem pluginu.'))
  const text = (await readFile(full, 'utf8')).replace(/^\uFEFF/, '')
  // Skrypty bash z konczeniami linii z Windows (CRLF) nie dzialaja w Linuksie.
  return s.runtime === 'powershell' ? text : text.replace(/\r\n/g, '\n')
}

function command(s: PluginScript, text: string, distro: string | null): [string, string[]] {
  if (s.runtime === 'powershell') {
    // UTF-8 na wyjsciu, inaczej polskie znaki psuja sie w dzienniku i w JSON.
    const prefix = "$ErrorActionPreference = 'Continue'\n[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n$OutputEncoding = [Console]::OutputEncoding\n"
    const encoded = Buffer.from(prefix + text, 'utf16le').toString('base64')
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded]]
  }
  if (!distro || !DISTRO_RE.test(distro)) throw new Error(tr('Ta akcja wymaga wybranej dystrybucji.'))
  const base = ['-d', distro]
  if (s.runtime === 'wsl-root') return ['wsl.exe', [...base, '-u', 'root', '--exec', 'bash', '-lc', text]]
  // Interaktywny bash laduje .bashrc (np. nvm), --exec omija dodatkowa powloke.
  return ['wsl.exe', [...base, '--exec', 'bash', '-ic', text]]
}

function findView(plugin: InstalledPlugin, viewId: string): PluginView {
  const v = plugin.manifest.views.find((x) => x.id === viewId)
  if (!v) throw new Error(tr('Nie znaleziono widoku pluginu.'))
  return v
}

/** Uruchamia skrypt i zwraca tekst miedzy znacznikami (smieci z .bashrc nie przeszkadzaja). */
async function captureScript(plugin: InstalledPlugin, viewId: string, s: PluginScript, distro: string | null, actionId: string) {
  const body = await scriptText(plugin, s)
  const text = s.runtime === 'powershell' ? `Write-Output '@@OMNITUX_BEGIN@@'\n${body}\nWrite-Output '@@OMNITUX_END@@'` : `echo @@OMNITUX_BEGIN@@\n${body}\necho @@OMNITUX_END@@`
  const [file, args] = command(s, text, distro)
  const env = buildEnv(plugin, distro, null, null, viewId, actionId)
  const out = await new Promise<{ code: number; stdout: string; stderr: string }>((res) => {
    const child = spawn(file, args, { windowsHide: true, env })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill(), 120000)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => (stderr += e.message))
    child.on('close', (code) => {
      clearTimeout(timer)
      res({ code: code ?? 1, stdout: stdout.replace(/\0/g, ''), stderr: stderr.replace(/\0/g, '') })
    })
  })
  const m = out.stdout.match(/@@OMNITUX_BEGIN@@\r?\n([\s\S]*?)@@OMNITUX_END@@/)
  if (!m) throw new Error((out.stderr || out.stdout).trim().slice(-1500) || tr('Skrypt zakończył się kodem {0}', out.code))
  return m[1]
}

export async function runSummary(id: string, viewId: string, distro: string | null) {
  const plugin = getPlugin(id)
  const view = findView(plugin, viewId)
  if (view.summary) return (await captureScript(plugin, viewId, view.summary, distro, 'summary')).trim().split(/\r?\n/)[0]?.slice(0, 120) ?? ''
  const rows = await runList(id, viewId, distro)
  return `${rows.length}`
}

export async function runList(id: string, viewId: string, distro: string | null) {
  const plugin = getPlugin(id)
  const view = findView(plugin, viewId)
  if (!view.list) return []
  const raw = await captureScript(plugin, viewId, view.list, distro, 'list')
  const body = raw.trim()
  if (!body) return []
  if (body.startsWith('[')) return JSON.parse(body) as Record<string, unknown>[]
  return body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('{'))
    .map((l) => {
      try {
        return JSON.parse(l) as Record<string, unknown>
      } catch {
        return null
      }
    })
    .filter((x): x is Record<string, unknown> => !!x)
}

export async function runAction(
  sender: WebContents,
  id: string,
  viewId: string,
  actionId: string,
  distro: string | null,
  row: Record<string, unknown> | null,
  input: string | null
): Promise<number> {
  const plugin = getPlugin(id)
  if (!plugin.enabled) throw new Error(tr('Plugin jest wyłączony.'))
  const view = findView(plugin, viewId)
  const action = [...(view.actions ?? []), ...(view.rowActions ?? [])].find((a) => a.id === actionId)
  if (!action) throw new Error(tr('Nie znaleziono akcji.'))
  const text = await scriptText(plugin, action)
  const [file, args] = command(action, text, distro)
  const env = buildEnv(plugin, distro, row, input, viewId, actionId)
  const jobId = nextJobId()
  let child: ReturnType<typeof spawn> | null = null
  const send = action.terminal
    ? (ch: string, ...a: unknown[]) => !sender.isDestroyed() && sender.send(ch, jobId, ...a)
    : taskSender(sender, jobId, { kind: 'plugin', title: `${plugin.manifest.name}: ${action.label}`, distro: distro ?? undefined, cancel: () => void child?.kill() })

  if (action.terminal) {
    // Programy interaktywne (np. ssh-keygen z pytaniami) otwieramy w osobnym oknie konsoli.
    // detached na Windows daje procesowi wlasne okno konsoli. Na koncu czekamy na Enter, zeby wynik nie zniknal.
    const keep = action.runtime === 'powershell' ? `${text}\nRead-Host 'Enter zamyka okno'` : `${text}\necho; read -r -p 'Enter zamyka okno '`
    const [tFile, tArgs] = command(action, keep, distro)
    spawn(tFile, tArgs, { env, detached: true, stdio: 'ignore', windowsHide: false }).unref()
    setTimeout(() => send('job:done', { ok: true }), 100)
    return jobId
  }

  setTimeout(() => {
    send('job:output', `>>> ${plugin.manifest.name}: ${action.label}\n`)
    child = spawn(file, args, { windowsHide: true, env })
    child.stdout!.on('data', (d) => send('job:output', String(d).replace(/\0/g, '')))
    child.stderr!.on('data', (d) => send('job:output', String(d).replace(/\0/g, '')))
    child.on('error', (e) => send('job:output', `${e.message}\n`))
    child.on('close', (code) => {
      log('plugin', id, actionId, 'exit', code)
      send('job:done', code === 0 ? { ok: true } : { ok: false, error: tr('Akcja zakończyła się kodem {0}', code) })
    })
  }, 50)
  return jobId
}
