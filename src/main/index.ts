import { app, BrowserWindow, dialog, ipcMain, net, shell } from 'electron'
import * as trayMod from './tray'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { getSystemInfo, listDisks, listPartitions } from './system'
import * as diskops from './diskops'
import type { DiskInstallOptions, PartitionFs, TraySettings } from '../shared/types'
import { log, logPath } from './log'
import * as wsl from './wsl'
import * as gui from './gui'
import * as pkgs from './packages'
import * as plugins from './plugins'
import * as cli from './clibridge'
import * as isoinst from './isoinstall'
import * as desk from './desktop'
import * as distrodl from './distrodl'
import * as bulk from './bulk'
import * as tasks from './tasks'
import * as setup from './wslsetup'
import * as updater from './updater'
import { getPrefs, setPrefs } from './prefs'
import type { BulkItem, BulkPlan, DesktopEnv, DesktopMode, DesktopTool, IsoInstallOptions, PackageSource } from '../shared/types'
import { readFile, writeFile } from 'node:fs/promises'
import { setLang, tr } from './i18n'
import { langFromLocale } from '../shared/i18n'

let win: BrowserWindow | null = null
// Windows laczy powiadomienia z aplikacja po tym identyfikatorze (ten sam co appId instalatora).
if (process.platform === 'win32') app.setAppUserModelId('app.omnitux')

// Okno bledu pokazujemy najwyzej raz na 10 s, zeby seria bledow nie zasypala uzytkownika oknami.
let lastErrorBox = 0
process.on('uncaughtException', (err) => {
  log('uncaughtException', err)
  if (Date.now() - lastErrorBox < 10000) return
  lastErrorBox = Date.now()
  dialog.showErrorBox(tr('OMNITUX: błąd'), tr('{0}\n\nSzczegóły w pliku:\n{1}', err.message, logPath()))
})

/**
 * Bezpieczenstwo IPC: kazde wywolanie musi pochodzic z naszej strony (plik aplikacji albo serwer deweloperski).
 * Gdyby do okna trafila obca strona, nie dostanie dostepu do WSL, plikow ani polecen.
 */
function trustedSender(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  const url = e.senderFrame?.url ?? ''
  if (url.startsWith('file://')) return true
  const dev = process.env.ELECTRON_RENDERER_URL
  return !!dev && url.startsWith(dev)
}
const rawHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel: string, listener: (e: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) => // eslint-disable-line @typescript-eslint/no-explicit-any
  rawHandle(channel, (e, ...args) => {
    if (!trustedSender(e)) {
      log('IPC odrzucone', channel, e.senderFrame?.url)
      throw new Error(tr('Odmowa dostępu.'))
    }
    return listener(e, ...args)
  })
const rawOn = ipcMain.on.bind(ipcMain)
ipcMain.on = ((channel: string, listener: (e: Electron.IpcMainEvent, ...args: any[]) => void) => // eslint-disable-line @typescript-eslint/no-explicit-any
  rawOn(channel, (e, ...args) => {
    if (trustedSender(e)) listener(e, ...args)
  })) as typeof ipcMain.on
process.on('unhandledRejection', (err) => log('unhandledRejection', err))

/**
 * Uprawnienia administratora.
 * Nie uzywamy "requireAdministrator" w manifescie exe: Chromium uruchamia wtedy proces GPU
 * z ograniczonym tokenem, dostaje blad 740 (wymagane podniesienie uprawnien) i aplikacja sie zamyka.
 * Zamiast tego exe startuje normalnie i sam uruchamia sie ponownie jako administrator.
 */
function isAdmin() {
  try {
    execFileSync('net.exe', ['session'], { stdio: 'ignore', windowsHide: true })
    return true
  } catch {
    return false
  }
}

function relaunchElevated(): boolean {
  // Wersja portable rozpakowuje sie do folderu tymczasowego; uruchamiamy ponownie oryginalny plik.
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
  const args = process.argv.slice(1).filter((a) => a !== '--elevated').concat('--elevated')
  const quote = (v: string) => `'${v.replace(/'/g, "''")}'`
  const argList = args.length ? ` -ArgumentList ${args.map(quote).join(',')}` : ''
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath ${quote(exe)}${argList} -Verb RunAs`], { windowsHide: true })
  return res.status === 0
}

let relaunching = false
if (process.platform === 'win32' && app.isPackaged && !process.argv.includes('--elevated') && !process.argv.includes('--no-elevate') && !isAdmin()) {
  // Gdy uzytkownik odmowi w oknie UAC, aplikacja dziala dalej bez uprawnien administratora.
  if (relaunchElevated()) {
    relaunching = true
    app.exit(0)
  } else log('Brak zgody na uprawnienia administratora, dzialam bez nich')
}

// Tylko jedna kopia aplikacji naraz. Druga kopia pokazuje okno pierwszej.
if (relaunching) {
  // nic: ta kopia zaraz sie zamknie
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showWindow())
}

// Na maszynach wirtualnych bez GPU mozna wylaczyc akceleracje: OMNITUX.exe --no-gpu
if (process.argv.includes('--no-gpu')) app.disableHardwareAcceleration()

/** Pokazuje okno; w trybie oszczednym moglo zostac zwolnione, wtedy tworzymy je od nowa. */
function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createWindow() {
  log('Start', { version: app.getVersion(), electron: process.versions.electron, argv: process.argv.slice(1) })
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'OMNITUX',
    backgroundColor: '#0a0a0a',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0a0a0a', symbolColor: '#888888', height: 40 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // Strona nie ma dostepu do Node; wszystko idzie przez waskie API w preload.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false
    }
  })

  const reveal = () => {
    if (win && !win.isVisible()) win.show()
  }
  win.once('ready-to-show', reveal)

  // Zamkniecie okna w trakcie instalacji zostawiloby procesy w WSL (albo dysk w polowie): pytamy i anulujemy.
  let closing = false
  win.on('close', (e) => {
    if (closing || !win) return
    // Zasobnik: krzyzyk chowa okno, aplikacja dziala dalej (konczy ja menu w zasobniku).
    if (trayMod.traySettings().tray && !trayMod.isQuitting()) {
      e.preventDefault()
      win.hide()
      trayMod.afterHide(win)
      return
    }
    const running = tasks.listTasks().filter((t) => t.state === 'running')
    if (!running.length) return
    e.preventDefault()
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: [tr('Anuluj zadania i zamknij'), tr('Nie zamykaj')],
      defaultId: 1,
      cancelId: 1,
      title: 'OMNITUX',
      message: tr('Trwają zadania: {0}', running.length),
      detail: running.map((t) => '• ' + t.title).join('\n')
    })
    if (r !== 0) {
      trayMod.setQuitting(false)
      return
    }
    closing = true
    Promise.all(running.map((t) => tasks.cancelTask(t.id)))
      .catch(() => {})
      .finally(() => win?.close())
  })
  const self = win
  win.on('closed', () => {
    if (win === self) win = null
  })
  // Gdyby "ready-to-show" nie nadeszlo (np. problem z GPU), pokazujemy okno i tak.
  setTimeout(reveal, 4000)

  win.webContents.on('did-fail-load', (_e, code, desc, url) => log('did-fail-load', code, desc, url))
  win.webContents.on('render-process-gone', (_e, details) => log('render-process-gone', details))
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') log('renderer', e.message)
  })

  // Okno nigdy nie przechodzi na inna strone; linki otwieramy w przegladarce.
  win.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (url.startsWith('file://') || (dev && url.startsWith(dev))) return
    e.preventDefault()
    if (/^https:\/\//.test(url)) shell.openExternal(url)
  })
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
  // Kamera, mikrofon, powiadomienia itp. nie sa potrzebne.
  win.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  if (app.isPackaged) win.webContents.on('devtools-opened', () => win?.webContents.closeDevTools())

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.on('child-process-gone', (_e, details) => log('child-process-gone', details))

// ---------- System ----------
ipcMain.handle('system:info', () => getSystemInfo())
ipcMain.handle('setup:readiness', () => setup.wslReadiness())
ipcMain.handle('setup:freeSpace', (_e, folder: string) => setup.freeSpace(folder))
ipcMain.handle('setup:installWsl', (e) => setup.installWsl(e.sender))
ipcMain.handle('setup:restart', () => guarded('setup:restart', setup.restartWindows))
ipcMain.handle('prefs:get', () => getPrefs())
ipcMain.handle('prefs:set', (_e, next: Parameters<typeof setPrefs>[0]) => setPrefs(next ?? {}))
ipcMain.handle('update:check', () => guarded('update:check', updater.checkUpdate))
ipcMain.handle('update:install', (e) =>
  updater.installUpdate(e.sender, () => {
    trayMod.setQuitting(true)
    app.quit()
  })
)
ipcMain.handle('disks:list', () => listDisks())
ipcMain.handle('disks:partitions', () => listPartitions())
ipcMain.handle('app:logPath', () => logPath())
ipcMain.handle('app:version', () => app.getVersion())
let applyTray = () => {}
ipcMain.handle('tray:get', () => trayMod.traySettings())
ipcMain.handle('tray:set', (_e, next: Partial<TraySettings>) => {
  const clean: Partial<TraySettings> = {}
  if (typeof next?.tray === 'boolean') clean.tray = next.tray
  if (typeof next?.eco === 'boolean') clean.eco = next.eco
  return trayMod.saveTraySettings(clean, applyTray)
})

ipcMain.handle('dialog:iso', async () => {
  const res = await dialog.showOpenDialog(win!, { title: tr('Wybierz obraz ISO'), properties: ['openFile'], filters: [{ name: tr('Obraz ISO'), extensions: ['iso'] }] })
  if (res.canceled || res.filePaths.length === 0) return null
  const path = res.filePaths[0]
  return { path, name: basename(path), sizeBytes: statSync(path).size }
})

ipcMain.handle('dialog:folder', async () => {
  const res = await dialog.showOpenDialog(win!, { title: tr('Wybierz folder'), properties: ['openDirectory', 'createDirectory'] })
  return res.canceled ? null : res.filePaths[0]
})

ipcMain.handle('dialog:tar', async () => {
  const res = await dialog.showOpenDialog(win!, {
    title: tr('Wybierz archiwum dystrybucji'),
    properties: ['openFile'],
    filters: [{ name: tr('Archiwum WSL'), extensions: ['tar', 'gz', 'tgz', 'wsl', 'vhdx'] }]
  })
  return res.canceled ? null : res.filePaths[0]
})

ipcMain.handle('net:fetchText', async (_e, url: string) => {
  try {
    if (typeof url !== 'string' || !/^https:\/\/[^\s]+$/.test(url) || url.length > 2048) return { ok: false, error: tr('Adres musi zaczynać się od https://') }
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 20000)
    try {
      const res = await net.fetch(url, { signal: ctl.signal })
      if (!res.ok) return { ok: false, error: tr('Serwer zwrócił kod {0}', res.status) }
      const text = await res.text()
      // Motywy i listy to male pliki; wieksze odpowiedzi odrzucamy.
      if (text.length > 2_000_000) return { ok: false, error: tr('Odpowiedź jest za duża.') }
      return { ok: true, text }
    } finally {
      clearTimeout(timer)
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

ipcMain.handle('shell:open', (_e, url: string) => {
  if (typeof url === 'string' && /^https:\/\/[^\s]+$/.test(url)) return shell.openExternal(url)
})

const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/
ipcMain.on('app:lang', (_e, l: string) => {
  setLang(l)
  applyTray()
})

ipcMain.on('window:titlebar', (_e, colors: { background: string; symbol: string }) => {
  if (!colors || !COLOR_RE.test(colors.background) || !COLOR_RE.test(colors.symbol)) return
  if (process.platform === 'win32') win?.setTitleBarOverlay({ color: colors.background, symbolColor: colors.symbol, height: 40 })
})

// ---------- WSL ----------
async function guarded<T>(label: string, fn: () => Promise<T> | T): Promise<T | { ok: false; error: string }> {
  try {
    return await fn()
  } catch (err) {
    log(label, err)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

ipcMain.handle('desk:status', (_e, n: string) => guarded('desk:status', () => desk.desktopStatus(n)))
ipcMain.handle('desk:install', (e, n: string, fam: 'debian' | 'arch', de: DesktopEnv | null, mode: DesktopTool | null) => desk.installDesktopParts(e.sender, n, fam, de, mode))
ipcMain.handle('desk:start', (_e, n: string, mode: DesktopMode, de: DesktopEnv, w: number, h: number) => guarded('desk:start', () => desk.startDesktop(n, mode, de, w, h)))
ipcMain.handle('desk:stop', (_e, n: string) => guarded('desk:stop', () => desk.stopDesktop(n)))
ipcMain.handle('desk:log', (_e, n: string) => guarded('desk:log', () => desk.desktopLog(n)))
ipcMain.handle('desk:viewer', () => guarded('desk:viewer', desk.downloadViewer))
ipcMain.handle('iso:helperState', () => guarded('iso:helperState', isoinst.helperState))
ipcMain.handle('iso:removeHelper', () => guarded('iso:removeHelper', isoinst.removeHelper))
ipcMain.handle('iso:detect', (e, iso: string) => isoinst.detectJob(e.sender, iso))
ipcMain.handle('disk:clear', (e, d: number) => diskops.clearDisk(e.sender, Number(d)))
ipcMain.handle('disk:create', (e, d: number, size: number | null, fs: PartitionFs, label: string) => diskops.createPartition(e.sender, Number(d), size === null ? null : Number(size), fs, String(label ?? '')))
ipcMain.handle('disk:remove', (e, d: number, p: number) => diskops.deletePartition(e.sender, Number(d), Number(p)))
ipcMain.handle('disk:format', (e, d: number, p: number, fs: PartitionFs, label: string) => diskops.formatPartition(e.sender, Number(d), Number(p), fs, String(label ?? '')))
ipcMain.handle('disk:resize', (e, d: number, p: number, size: number) => diskops.resizePartition(e.sender, Number(d), Number(p), Number(size)))
ipcMain.handle('disk:supportedSize', (_e, d: number, p: number) => diskops.supportedSize(Number(d), Number(p)))
ipcMain.handle('disk:install', (e, o: DiskInstallOptions) => diskops.installToDisk(e.sender, o))
ipcMain.handle('dl:catalog', () => distrodl.catalog())
ipcMain.handle('dl:resolve', (_e, id: string, v: string) => guarded('dl:resolve', async () => ({ ok: true as const, info: await distrodl.resolveDistro(String(id), String(v)) })))
ipcMain.handle('dl:download', (e, id: string, v: string, folder: string) => distrodl.downloadDistro(e.sender, String(id), String(v), String(folder)))
ipcMain.handle('dl:cancel', (_e, job: number) => tasks.cancelTask(Number(job)))
ipcMain.handle('iso:install', (e, o: IsoInstallOptions) => isoinst.install(e.sender, o))
ipcMain.handle('wsl:list', () => guarded('wsl:list', wsl.listDistros))
ipcMain.handle('wsl:osInfo', (_e, name: string) => guarded('wsl:osInfo', () => wsl.distroOsInfo(name)))
ipcMain.handle('wsl:terminal', (_e, name: string) => guarded('wsl:terminal', () => wsl.openTerminal(name)))
ipcMain.handle('wsl:explorer', (_e, name: string, linuxPath = '/') =>
  guarded('wsl:explorer', () => {
    spawn('explorer.exe', [wsl.uncPath(name, linuxPath)], { detached: true, stdio: 'ignore' }).unref()
    return { ok: true as const }
  })
)
ipcMain.handle('wsl:start', (_e, name: string) => guarded('wsl:start', () => wsl.startDistro(name)))
ipcMain.handle('wsl:terminate', (_e, name: string) => guarded('wsl:terminate', () => wsl.terminate(name)))
ipcMain.handle('wsl:closeTerminals', (_e, name: string) => guarded('wsl:closeTerminals', () => wsl.closeTerminals(name)))
ipcMain.handle('wsl:shutdown', () => guarded('wsl:shutdown', wsl.shutdownAll))
ipcMain.handle('wsl:setDefault', (_e, name: string) => guarded('wsl:setDefault', () => wsl.setDefault(name)))
ipcMain.handle('wsl:setVersion', (_e, name: string, v: 1 | 2) => guarded('wsl:setVersion', () => wsl.setVersion(name, v)))
ipcMain.handle('wsl:export', async (_e, name: string) => {
  const res = await dialog.showSaveDialog(win!, {
    title: tr('Eksportuj {0}', name),
    defaultPath: `${name}-${new Date().toISOString().slice(0, 10)}.tar`,
    filters: [{ name: tr('Archiwum TAR'), extensions: ['tar'] }]
  })
  if (res.canceled || !res.filePath) return null
  return guarded('wsl:export', () => wsl.exportDistro(name, res.filePath!))
})
ipcMain.handle('wsl:move', (_e, name: string, folder: string) => guarded('wsl:move', () => wsl.moveDistro(name, folder)))
ipcMain.handle('wsl:import', (_e, name: string, folder: string, file: string) => guarded('wsl:import', () => wsl.importDistro(name, folder, file)))
ipcMain.handle('wsl:clone', (_e, source: string, target: string, folder: string) => guarded('wsl:clone', () => wsl.cloneDistro(source, target, folder)))
ipcMain.handle('wsl:unregister', (_e, name: string) => guarded('wsl:unregister', () => wsl.unregister(name)))
ipcMain.handle('wsl:listFiles', (_e, name: string, p: string) => guarded('wsl:listFiles', () => wsl.listFiles(name, p)))
ipcMain.handle('wsl:mkdir', (_e, name: string, p: string) => guarded('wsl:mkdir', () => wsl.makeDir(name, p)))
ipcMain.handle('wsl:upload', async (_e, name: string, dir: string, kind: 'files' | 'folder') => {
  const res = await dialog.showOpenDialog(win!, {
    title: tr('Kopiuj do {0}:{1}', name, dir),
    properties: kind === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections']
  })
  if (res.canceled || res.filePaths.length === 0) return null
  return guarded('wsl:upload', () => wsl.copyIn(name, dir, res.filePaths))
})
ipcMain.handle('wsl:download', async (_e, name: string, paths: string[]) => {
  const res = await dialog.showOpenDialog(win!, { title: tr('Zapisz w folderze'), properties: ['openDirectory', 'createDirectory'] })
  if (res.canceled || res.filePaths.length === 0) return null
  return guarded('wsl:download', () => wsl.copyOut(name, paths, res.filePaths[0]))
})

// ---------- GUI ----------
ipcMain.handle('gui:status', (_e, name: string) => guarded('gui:status', () => gui.guiStatus(name)))
ipcMain.handle('gui:installDesktop', (e, name: string, user: string | null) => gui.installDesktop(e.sender, name, user))
ipcMain.handle('gui:installApps', (e, name: string, family: 'debian' | 'arch') => gui.installApps(e.sender, name, family))
ipcMain.handle('gui:updateWsl', (e) => gui.updateWsl(e.sender))
ipcMain.handle('gui:launchDesktop', (_e, name: string) => guarded('gui:launchDesktop', () => gui.launchDesktop(name)))
ipcMain.handle('gui:stopDesktop', (_e, name: string) => guarded('gui:stopDesktop', () => gui.stopDesktop(name)))
ipcMain.handle('gui:launchApp', (_e, name: string, exec: string) => guarded('gui:launchApp', () => gui.launchApp(name, exec)))
app.on('before-quit', () => {
  trayMod.setQuitting(true)
  gui.stopAll()
  desk.stopAllDesktops()
})

// ---------- Pakiety i komendy ----------
ipcMain.handle('pkg:sources', (_e, d: string) => guarded('pkg:sources', async () => ({ ok: true as const, sources: await pkgs.availableSources(d) })))
ipcMain.handle('pkg:list', (_e, d: string, s: PackageSource) => guarded('pkg:list', async () => ({ ok: true as const, packages: await pkgs.listPackages(d, s) })))
ipcMain.handle('pkg:details', (_e, d: string, s: PackageSource, p: string) => guarded('pkg:details', async () => ({ ok: true as const, text: await pkgs.packageDetails(d, s, p) })))
ipcMain.handle('pkg:remove', (e, d: string, s: PackageSource, p: string, loc: string | null) => pkgs.removePackage(e.sender, d, s, p, loc))
ipcMain.handle('pkg:outdated', (_e, d: string, s: PackageSource, refresh: boolean) =>
  guarded('pkg:outdated', async () => ({ ok: true as const, updates: await pkgs.outdatedPackages(d, s, refresh) }))
)
ipcMain.handle('pkg:update', (e, d: string, s: PackageSource, names: string[]) => pkgs.updatePackages(e.sender, d, s, names))
ipcMain.handle('bulk:check', (_e, d: string[], items: BulkItem[]) => guarded('bulk:check', async () => ({ ok: true as const, results: await bulk.check(d, items) })))
ipcMain.handle('bulk:run', (e, plans: BulkPlan[]) => guarded('bulk:run', () => ({ ok: true as const, job: bulk.run(e.sender, plans) })))
ipcMain.handle('bulk:cancel', (_e, job: number) => tasks.cancelTask(Number(job)))
ipcMain.handle('tasks:list', () => tasks.listTasks())
ipcMain.handle('tasks:cancel', (_e, id: number) => tasks.cancelTask(Number(id)))
ipcMain.handle('tasks:dismiss', (_e, id: number) => tasks.dismissTask(Number(id)))
ipcMain.handle('bulk:loadCustom', () => bulk.loadCustom())
ipcMain.handle('bulk:saveCustom', (_e, items: BulkItem[]) => bulk.saveCustom(items))
ipcMain.handle('pkg:run', (e, d: string, text: string, stop: boolean) => pkgs.runCommands(e.sender, d, text, stop))
ipcMain.handle('pkg:openTxt', async () => {
  const res = await dialog.showOpenDialog(win!, { title: tr('Wczytaj komendy'), properties: ['openFile'], filters: [{ name: tr('Plik tekstowy'), extensions: ['txt', 'sh'] }] })
  if (res.canceled || !res.filePaths[0]) return null
  return readFile(res.filePaths[0], 'utf8')
})
ipcMain.handle('pkg:saveTxt', async (_e, text: string, name: string) => {
  const res = await dialog.showSaveDialog(win!, { title: tr('Zapisz komendy'), defaultPath: name, filters: [{ name: tr('Plik tekstowy'), extensions: ['txt'] }] })
  if (res.canceled || !res.filePath) return false
  await writeFile(res.filePath, text, 'utf8')
  return true
})

// ---------- Pluginy ----------
const ok = <T>(fn: () => Promise<T> | T) => async () => {
  await fn()
  return { ok: true as const }
}
ipcMain.handle('plugins:list', () => plugins.listPlugins())
ipcMain.handle('plugins:pickZip', async () => {
  const res = await dialog.showOpenDialog(win!, { title: tr('Importuj plugin'), properties: ['openFile'], filters: [{ name: tr('Plugin OMNITUX'), extensions: ['zip'] }] })
  return res.canceled ? null : res.filePaths[0]
})
ipcMain.handle('plugins:inspect', (_e, path: string) => guarded('plugins:inspect', async () => ({ ok: true as const, ...(await plugins.inspectZip(path)) })))
ipcMain.handle('plugins:install', (_e, token: string) => guarded('plugins:install', ok(() => plugins.installPending(token))))
ipcMain.handle('plugins:uninstall', (_e, id: string) => guarded('plugins:uninstall', ok(() => plugins.uninstall(id))))
ipcMain.handle('plugins:setEnabled', (_e, id: string, v: boolean) => plugins.setEnabled(id, v))
ipcMain.handle('plugins:saveSettings', (_e, id: string, v: Record<string, string | number | boolean>) => plugins.saveSettings(id, v))
ipcMain.handle('plugins:resetSettings', (_e, id: string) => plugins.resetSettings(id))
ipcMain.handle('plugins:runList', (_e, id: string, view: string, distro: string | null) =>
  guarded('plugins:runList', async () => ({ ok: true as const, rows: await plugins.runList(id, view, distro) }))
)
ipcMain.handle('plugins:runAction', (e, id: string, view: string, action: string, distro: string | null, row: Record<string, unknown> | null, input: string | null) =>
  plugins.runAction(e.sender, id, view, action, distro, row, input)
)
ipcMain.handle('plugins:runSummary', (_e, id: string, view: string, distro: string | null) =>
  guarded('plugins:runSummary', async () => ({ ok: true as const, text: await plugins.runSummary(id, view, distro) }))
)
ipcMain.handle('plugins:exportZip', async (_e, id: string) => {
  const res = await dialog.showSaveDialog(win!, { title: tr('Eksportuj plugin'), defaultPath: `${id}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] })
  if (res.canceled || !res.filePath) return false
  plugins.exportZip(id, res.filePath)
  return true
})

// ---------- Most CLI ----------
ipcMain.handle('cli:state', () => cli.state())
ipcMain.handle('cli:detect', (_e, distro: string, extra: string[]) =>
  guarded('cli:detect', async () => {
    const tools = await cli.detect(distro, extra)
    const conflicts = await cli.windowsHas(tools.map((t) => t.name))
    return { ok: true as const, tools: tools.map((t) => ({ ...t, windowsConflict: conflicts.includes(t.name) })) }
  })
)
ipcMain.handle('cli:share', (_e, name: string, distro: string) => guarded('cli:share', ok(() => cli.share(name, distro))))
ipcMain.handle('cli:unshare', (_e, name: string) => guarded('cli:unshare', ok(() => cli.unshare(name))))
ipcMain.handle('cli:addToPath', () => guarded('cli:addToPath', ok(() => cli.addToPath())))

app.whenReady().then(() => {
  if (relaunching) return
  setLang(langFromLocale(app.getLocale()))
  trayMod.loadTraySettings()
  createWindow()
  applyTray = trayMod.initTray(showWindow)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // Okno zwolnione w trybie oszczednym: aplikacja zyje dalej w zasobniku.
  if (trayMod.traySettings().tray && !trayMod.isQuitting()) return
  if (process.platform !== 'darwin') app.quit()
})
