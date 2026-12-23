import { contextBridge, ipcRenderer } from 'electron'
import type { BulkState, OmnituxApi, StepState, TaskInfo } from '../shared/types'

const api: OmnituxApi = {
  getSystemInfo: () => ipcRenderer.invoke('system:info'),
  setup: {
    readiness: () => ipcRenderer.invoke('setup:readiness'),
    freeSpace: (folder) => ipcRenderer.invoke('setup:freeSpace', folder),
    installWsl: () => ipcRenderer.invoke('setup:installWsl'),
    restart: () => ipcRenderer.invoke('setup:restart')
  },
  prefs: { get: () => ipcRenderer.invoke('prefs:get'), set: (next) => ipcRenderer.invoke('prefs:set', next) },
  updates: { check: () => ipcRenderer.invoke('update:check'), install: () => ipcRenderer.invoke('update:install') },
  listDisks: () => ipcRenderer.invoke('disks:list'),
  listPartitions: () => ipcRenderer.invoke('disks:partitions'),
  pickIso: () => ipcRenderer.invoke('dialog:iso'),
  pickFolder: () => ipcRenderer.invoke('dialog:folder'),
  pickTarFile: () => ipcRenderer.invoke('dialog:tar'),
  getLogPath: () => ipcRenderer.invoke('app:logPath'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  tray: { get: () => ipcRenderer.invoke('tray:get'), set: (next) => ipcRenderer.invoke('tray:set', next) },
  fetchText: (url) => ipcRenderer.invoke('net:fetchText', url),
  openExternal: (url) => ipcRenderer.invoke('shell:open', url),
  setTitleBarColors: (colors) => ipcRenderer.send('window:titlebar', colors),
  setLanguage: (l) => ipcRenderer.send('app:lang', l),
  gui: {
    status: (name) => ipcRenderer.invoke('gui:status', name),
    desktopStatus: (name) => ipcRenderer.invoke('desk:status', name),
    installDesktopParts: (name, fam, de, mode) => ipcRenderer.invoke('desk:install', name, fam, de, mode),
    startDesktop: (name, mode, de, w, h) => ipcRenderer.invoke('desk:start', name, mode, de, w, h),
    stopSession: (name) => ipcRenderer.invoke('desk:stop', name),
    desktopLog: (name) => ipcRenderer.invoke('desk:log', name),
    downloadViewer: () => ipcRenderer.invoke('desk:viewer'),
    installDesktop: (name, user) => ipcRenderer.invoke('gui:installDesktop', name, user),
    installApps: (name, family) => ipcRenderer.invoke('gui:installApps', name, family),
    updateWsl: () => ipcRenderer.invoke('gui:updateWsl'),
    launchDesktop: (name) => ipcRenderer.invoke('gui:launchDesktop', name),
    stopDesktop: (name) => ipcRenderer.invoke('gui:stopDesktop', name),
    launchApp: (name, exec) => ipcRenderer.invoke('gui:launchApp', name, exec),
    onJobOutput: (cb) => {
      const h = (_e: unknown, id: number, chunk: string) => cb(id, chunk)
      ipcRenderer.on('job:output', h)
      return () => ipcRenderer.removeListener('job:output', h)
    },
    onJobDone: (cb) => {
      const h = (_e: unknown, id: number, res: { ok: boolean; error?: string }) => cb(id, res as never)
      ipcRenderer.on('job:done', h)
      return () => ipcRenderer.removeListener('job:done', h)
    }
  },
  iso: {
    helperState: () => ipcRenderer.invoke('iso:helperState'),
    removeHelper: () => ipcRenderer.invoke('iso:removeHelper'),
    detect: (iso) => ipcRenderer.invoke('iso:detect', iso),
    install: (o) => ipcRenderer.invoke('iso:install', o),
    onProgress: (cb) => {
      const h = (_e: unknown, id: number, done: number, total: number) => cb(id, done, total)
      ipcRenderer.on('job:progress', h)
      return () => ipcRenderer.removeListener('job:progress', h)
    },
    onDone: (cb) => {
      const h = (_e: unknown, id: number, res: unknown) => cb(id, res as never)
      ipcRenderer.on('job:done', h)
      return () => ipcRenderer.removeListener('job:done', h)
    }
  },
  disk: {
    clear: (d) => ipcRenderer.invoke('disk:clear', d),
    create: (d, size, fs, label) => ipcRenderer.invoke('disk:create', d, size, fs, label),
    remove: (d, p) => ipcRenderer.invoke('disk:remove', d, p),
    format: (d, p, fs, label) => ipcRenderer.invoke('disk:format', d, p, fs, label),
    resize: (d, p, size) => ipcRenderer.invoke('disk:resize', d, p, size),
    supportedSize: (d, p) => ipcRenderer.invoke('disk:supportedSize', d, p),
    install: (o) => ipcRenderer.invoke('disk:install', o)
  },
  distros: {
    catalog: () => ipcRenderer.invoke('dl:catalog'),
    resolve: (id, v) => ipcRenderer.invoke('dl:resolve', id, v),
    download: (id, v, folder) => ipcRenderer.invoke('dl:download', id, v, folder),
    cancel: (job) => ipcRenderer.invoke('dl:cancel', job)
  },
  packages: {
    sources: (d) => ipcRenderer.invoke('pkg:sources', d),
    list: (d, s) => ipcRenderer.invoke('pkg:list', d, s),
    details: (d, s, p) => ipcRenderer.invoke('pkg:details', d, s, p),
    remove: (d, s, p, loc) => ipcRenderer.invoke('pkg:remove', d, s, p, loc),
    runCommands: (d, text, stop) => ipcRenderer.invoke('pkg:run', d, text, stop),
    outdated: (d, s, refresh) => ipcRenderer.invoke('pkg:outdated', d, s, refresh),
    update: (d, s, names) => ipcRenderer.invoke('pkg:update', d, s, names),
    openTxt: () => ipcRenderer.invoke('pkg:openTxt'),
    saveTxt: (text, name) => ipcRenderer.invoke('pkg:saveTxt', text, name),
    onStep: (cb) => {
      const h = (_e: unknown, id: number, index: number, state: StepState) => cb(id, index, state)
      ipcRenderer.on('job:step', h)
      return () => ipcRenderer.removeListener('job:step', h)
    }
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    cancel: (id) => ipcRenderer.invoke('tasks:cancel', id),
    dismiss: (id) => ipcRenderer.invoke('tasks:dismiss', id),
    onUpdate: (cb) => {
      const h = (_e: unknown, list: TaskInfo[]) => cb(list)
      ipcRenderer.on('tasks:update', h)
      return () => ipcRenderer.removeListener('tasks:update', h)
    }
  },
  bulk: {
    check: (d, items) => ipcRenderer.invoke('bulk:check', d, items),
    run: (plans) => ipcRenderer.invoke('bulk:run', plans),
    cancel: (job) => ipcRenderer.invoke('bulk:cancel', job),
    loadCustom: () => ipcRenderer.invoke('bulk:loadCustom'),
    saveCustom: (items) => ipcRenderer.invoke('bulk:saveCustom', items),
    onState: (cb) => {
      const h = (_e: unknown, s: BulkState) => cb(s)
      ipcRenderer.on('bulk:state', h)
      return () => ipcRenderer.removeListener('bulk:state', h)
    }
  },
  plugins: {
    list: () => ipcRenderer.invoke('plugins:list'),
    pickZip: () => ipcRenderer.invoke('plugins:pickZip'),
    inspectZip: (path) => ipcRenderer.invoke('plugins:inspect', path),
    install: (token) => ipcRenderer.invoke('plugins:install', token),
    uninstall: (id) => ipcRenderer.invoke('plugins:uninstall', id),
    setEnabled: (id, v) => ipcRenderer.invoke('plugins:setEnabled', id, v),
    saveSettings: (id, v) => ipcRenderer.invoke('plugins:saveSettings', id, v),
    resetSettings: (id) => ipcRenderer.invoke('plugins:resetSettings', id),
    runList: (id, view, distro) => ipcRenderer.invoke('plugins:runList', id, view, distro),
    runAction: (id, view, action, distro, row, input) => ipcRenderer.invoke('plugins:runAction', id, view, action, distro, row, input),
    exportZip: (id) => ipcRenderer.invoke('plugins:exportZip', id),
    runSummary: (id, view, distro) => ipcRenderer.invoke('plugins:runSummary', id, view, distro)
  },
  cli: {
    state: () => ipcRenderer.invoke('cli:state'),
    detect: (distro, extra) => ipcRenderer.invoke('cli:detect', distro, extra),
    share: (name, distro) => ipcRenderer.invoke('cli:share', name, distro),
    unshare: (name) => ipcRenderer.invoke('cli:unshare', name),
    addToPath: () => ipcRenderer.invoke('cli:addToPath')
  },
  wsl: {
    list: () => ipcRenderer.invoke('wsl:list'),
    osInfo: (name) => ipcRenderer.invoke('wsl:osInfo', name),
    openTerminal: (name) => ipcRenderer.invoke('wsl:terminal', name),
    openExplorer: (name, p) => ipcRenderer.invoke('wsl:explorer', name, p),
    start: (name) => ipcRenderer.invoke('wsl:start', name),
    terminate: (name) => ipcRenderer.invoke('wsl:terminate', name),
    closeTerminals: (name) => ipcRenderer.invoke('wsl:closeTerminals', name),
    shutdown: () => ipcRenderer.invoke('wsl:shutdown'),
    setDefault: (name) => ipcRenderer.invoke('wsl:setDefault', name),
    setVersion: (name, v) => ipcRenderer.invoke('wsl:setVersion', name, v),
    exportTo: (name) => ipcRenderer.invoke('wsl:export', name),
    importFrom: (name, folder, file) => ipcRenderer.invoke('wsl:import', name, folder, file),
    clone: (source, target, folder) => ipcRenderer.invoke('wsl:clone', source, target, folder),
    move: (name, folder) => ipcRenderer.invoke('wsl:move', name, folder),
    unregister: (name) => ipcRenderer.invoke('wsl:unregister', name),
    listFiles: (name, p) => ipcRenderer.invoke('wsl:listFiles', name, p),
    uploadTo: (name, dir, kind) => ipcRenderer.invoke('wsl:upload', name, dir, kind),
    downloadFrom: (name, paths) => ipcRenderer.invoke('wsl:download', name, paths),
    makeDir: (name, p) => ipcRenderer.invoke('wsl:mkdir', name, p)
  }
}

contextBridge.exposeInMainWorld('omnitux', api)
