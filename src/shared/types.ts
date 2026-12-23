import type { DiskPlan, LostPartition } from './partplan'
export interface SystemInfo {
  platform: string
  windowsBuild: number | null
  windowsName: string
  isAdmin: boolean
  wsl: { installed: boolean; version: string | null; supportsMount: boolean }
}

/** Rodzina dystrybucji (menedzer pakietow i sposob konfiguracji). */
export type DistroFamily = 'debian' | 'arch' | 'fedora' | 'suse' | 'void' | 'gentoo' | 'other'

export interface PhysicalDisk {
  number: number
  name: string
  sizeBytes: number
  partitionStyle: string
  busType: string
  isSystem: boolean
  isBoot: boolean
  isOffline: boolean
  isReadOnly?: boolean
  /** Staly identyfikator dysku (numer dysku moze sie zmienic po podlaczeniu innego). */
  uniqueId?: string
  /** false: Windows zglasza awarie dysku. */
  healthy?: boolean
  /** Dysk dynamiczny (LDM) albo czesc puli magazynu. */
  managed?: boolean
}

/** Partycja albo wolne miejsce na dysku (podglad, tylko odczyt). */
export interface DiskPartition {
  /** 0 dla wolnego miejsca. */
  number: number
  offsetBytes: number
  sizeBytes: number
  /** efi, msr, recovery, basic, linux, swap, unknown albo free */
  kind: string
  driveLetter: string | null
  fileSystem: string | null
  label: string | null
  freeBytes: number | null
  isSystem: boolean
  isBoot: boolean
  isHidden: boolean
  guid?: string | null
  gptType?: string | null
  mbrType?: number | null
  /** BitLocker: on = wlaczony i odblokowany, locked = zablokowany, busy = trwa szyfrowanie. */
  encryption?: 'on' | 'locked' | 'busy' | null
  hasPageFile?: boolean
  /** Partycja rozszerzona MBR. */
  isExtended?: boolean
  /** Tylko w podgladzie planu: co plan zrobi z ta partycja. */
  pending?: 'create' | 'format' | 'resize' | 'label' | 'letter' | 'restore'
}

export type PartitionFs = 'ntfs' | 'exfat' | 'fat32' | 'ext4' | 'btrfs' | 'xfs' | 'swap' | 'none'

export interface DiskInstallOptions {
  iso: string
  disk: number
  /** Numer dysku wpisany przez uzytkownika jako potwierdzenie. */
  confirm: string
  user: string
  password: string
  hostname: string
  locale: string
  timezone: string
  keymap: string
}

export interface DiskApi {
  /** Wykonuje plan zmian partycji (jeden dysk). */
  apply(plan: DiskPlan): Promise<number>
  /** Najmniejszy i najwiekszy rozmiar partycji; blocker = plik, ktorego Windows nie umie przesunac. */
  supportedSize(disk: number, offset: number): Promise<SizeLimits>
  /** Wlacza dysk w trybie offline. */
  online(disk: number): Promise<OpResult>
  hibernateOff(): Promise<OpResult>
  install(opts: DiskInstallOptions): Promise<number>
}

export type SizeLimits = { ok: true; min: number; max: number; blocker: string | null; hibernation: boolean } | { ok: false; error: string }

export interface DiskLayout {
  disk: PhysicalDisk
  partitions: DiskPartition[]
  /** Usuniete partycje do odtworzenia. */
  lost?: LostPartition[]
}

export interface IsoFile {
  path: string
  name: string
  sizeBytes: number
}

/** System znaleziony w ISO. */
export interface IsoInfo {
  kind: string
  label: string
  layers: string[]
  compression: string[]
  id: string
  idLike: string
  name: string
  version: string
  sizeKb: number
  family: DistroFamily
}

export interface IsoInstallOptions {
  iso: string
  name: string
  folder: string
  user: string
  password: string
  hostname: string
  systemd: boolean
  makeDefault: boolean
  /** Uzyj hasla zapisanego w Ustawieniach (gdy password jest puste). */
  savedPassword?: boolean
}

export interface IsoInstallApi {
  helperState(): Promise<{ installed: boolean }>
  removeHelper(): Promise<OpResult>
  /** Zadanie: przygotowanie pomocnika i odczyt ISO. Wynik przychodzi w onDone. */
  detect(iso: string): Promise<number>
  install(opts: IsoInstallOptions): Promise<number>
  onProgress(cb: (id: number, doneKb: number, totalKb: number) => void): () => void
  onDone(cb: (id: number, res: { ok: true; info?: IsoInfo; path?: string; timings?: number[] } | { ok: false; error: string }) => void): () => void
}

/** Dystrybucja do pobrania z oficjalnego serwera. */
export interface DistroCatalogEntry {
  id: string
  name: string
  family: Exclude<DistroFamily, 'other'>
  description: string
  variants: { id: string; label: string }[]
  home: string
}

export interface DistroResolved {
  file: string
  url: string
  sha256: string
  sumsUrl: string
}

export interface DistroDownloadApi {
  catalog(): Promise<DistroCatalogEntry[]>
  resolve(id: string, variant: string): Promise<{ ok: true; info: DistroResolved } | { ok: false; error: string }>
  /** Zadanie pobierania. Postep: iso.onProgress (bajty), koniec: iso.onDone z path. */
  download(id: string, variant: string, folder: string): Promise<number>
  cancel(job: number): Promise<void>
}

export interface OmnituxApi {
  iso: IsoInstallApi
  distros: DistroDownloadApi
  wsl: WslApi
  gui: GuiApi
  packages: PackagesApi
  bulk: BulkApi
  tasks: TasksApi
  plugins: import('./plugins').PluginsApi
  cli: CliBridgeApi
  pickTarFile(): Promise<string | null>
  getLogPath(): Promise<string>
  getVersion(): Promise<string>
  tray: { get(): Promise<TraySettings>; set(next: Partial<TraySettings>): Promise<TraySettings> }
  /** Jezyk komunikatow z procesu glownego. */
  setLanguage(lang: string): void
  getSystemInfo(): Promise<SystemInfo>
  setup: SetupApi
  prefs: { get(): Promise<AppPrefs>; set(next: Partial<AppPrefs> & { password?: string | null }): Promise<AppPrefs> }
  updates: { check(): Promise<{ ok: true; update: UpdateInfo | null } | { ok: false; error: string }>; install(): Promise<number> }
  listDisks(): Promise<{ ok: true; disks: PhysicalDisk[] } | { ok: false; error: string }>
  listPartitions(): Promise<{ ok: true; layouts: DiskLayout[]; usedLetters: string[] } | { ok: false; error: string }>
  disk: DiskApi
  pickIso(): Promise<IsoFile | null>
  pickFolder(): Promise<string | null>
  fetchText(url: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  openExternal(url: string): Promise<void>
  setTitleBarColors(colors: { background: string; symbol: string }): void
}

export type OpResult = { ok: true } | { ok: false; error: string }

export interface WslDistro {
  name: string
  isDefault: boolean
  running: boolean
  state: string
  version: number
  basePath: string | null
  diskBytes: number | null
}

export interface WslFileEntry {
  name: string
  isDir: boolean
  isLink: boolean
  size: number
  mtimeMs: number
}

export interface WslApi {
  list(): Promise<{ ok: true; distros: WslDistro[] } | { ok: false; error: string }>
  osInfo(name: string): Promise<{ ok: true; prettyName: string | null; kernel: string | null; user: string | null } | { ok: false; error: string }>
  openTerminal(name: string): Promise<OpResult>
  openExplorer(name: string, linuxPath?: string): Promise<OpResult>
  start(name: string): Promise<OpResult>
  terminate(name: string): Promise<OpResult>
  closeTerminals(name: string): Promise<OpResult>
  shutdown(): Promise<OpResult>
  setDefault(name: string): Promise<OpResult>
  setVersion(name: string, version: 1 | 2): Promise<OpResult>
  exportTo(name: string): Promise<OpResult | null>
  importFrom(name: string, folder: string, file: string): Promise<OpResult>
  clone(source: string, target: string, folder: string): Promise<OpResult>
  move(name: string, folder: string): Promise<OpResult>
  unregister(name: string): Promise<OpResult>
  listFiles(name: string, linuxPath: string): Promise<{ ok: true; entries: WslFileEntry[] } | { ok: false; error: string }>
  uploadTo(name: string, linuxDir: string, kind: 'files' | 'folder'): Promise<OpResult | null>
  downloadFrom(name: string, linuxPaths: string[]): Promise<OpResult | null>
  makeDir(name: string, linuxPath: string): Promise<OpResult>
}

export interface GuiStatus {
  family: 'debian' | 'arch' | 'other'
  osId: string
  defaultUser: string | null
  /** Czy dziala WSLg (okna aplikacji Linuxa w Windows). */
  wslg: boolean
  /** Czy zainstalowany jest pulpit XFCE i serwer xrdp. */
  desktop: boolean
  desktopSupported: boolean
  apps: { name: string; exec: string }[]
}

export type DesktopEnv =
  | 'kde' | 'xfce' | 'gnome' | 'mate' | 'cinnamon' | 'lxqt' | 'budgie' | 'lxde' | 'i3' | 'openbox' | 'enlightenment'
  | 'kde-wayland' | 'gnome-wayland' | 'cosmic' | 'niri' | 'hyprland' | 'sway' | 'wayfire' | 'labwc' | 'river'
  /** Pulpit wykryty z pliku sesji w dystrybucji: session:w:<plik>.desktop (Wayland) albo session:x:<plik>.desktop (X11). */
  | `session:${'w' | 'x'}:${string}`
/** Czesci do doinstalowania dla trybu wyswietlania ('wayland' = sesja Wayland w oknie WSLg). */
export type DesktopTool = 'vnc' | 'wslg' | 'rdp' | 'seamless' | 'wayland'
/** Sposob pokazania pulpitu: okno/pelny ekran (VNC jak Win-KeX), okno WSLg albo Pulpit zdalny. */
export type DesktopMode = 'window' | 'fullscreen' | 'seamless' | 'wslg' | 'rdp'

export interface DesktopStatus {
  family: 'debian' | 'arch' | 'other'
  defaultUser: string | null
  wslg: boolean
  /** Zainstalowane pulpity (znane i wykryte z plikow sesji). */
  desktops: DesktopEnv[]
  /** Nazwy wykrytych pulpitow (id session:...). */
  sessionLabels: Record<string, string>
  /** Pulpit, z ktorym przyszla dystrybucja (z plikow sesji) – domyslny wybor. */
  preferred: DesktopEnv | null
  /** Czy sa narzedzia dla trybow. */
  tools: { vnc: boolean; wslg: boolean; rdp: boolean; seamless: boolean; wayland: boolean }
  /** Czy VcXsrv jest juz w Windows. */
  vcxsrv: boolean
  /** Czy TigerVNC Viewer jest juz pobrany. */
  viewer: boolean
  running: { mode: DesktopMode; desktop: DesktopEnv; port: number } | null
}

export interface GuiApi {
  desktopStatus(name: string): Promise<{ ok: true; status: DesktopStatus } | { ok: false; error: string }>
  installDesktopParts(name: string, family: 'debian' | 'arch', desktop: DesktopEnv | null, mode: DesktopTool | null): Promise<number>
  startDesktop(name: string, mode: DesktopMode, desktop: DesktopEnv, width: number, height: number): Promise<OpResult>
  stopSession(name: string): Promise<OpResult>
  /** Koncowki dziennikow ostatniej sesji pulpitu (do zgloszenia bledu). */
  desktopLog(name: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  downloadViewer(): Promise<OpResult>
  status(name: string): Promise<{ ok: true; status: GuiStatus } | { ok: false; error: string }>
  installDesktop(name: string, user: string | null): Promise<number>
  installApps(name: string, family: 'debian' | 'arch'): Promise<number>
  updateWsl(): Promise<number>
  launchDesktop(name: string): Promise<OpResult>
  stopDesktop(name: string): Promise<OpResult>
  launchApp(name: string, exec: string): Promise<OpResult>
  onJobOutput(cb: (id: number, chunk: string) => void): () => void
  onJobDone(cb: (id: number, result: OpResult) => void): () => void
}

export type PackageSource = 'apt' | 'pacman' | 'npm' | 'pip' | 'pipx' | 'cargo' | 'npx'

export interface PackageInfo {
  name: string
  version: string
  location: string | null
}

export type StepState = 'running' | 'ok' | 'error' | 'skipped'

export interface PackagesApi {
  sources(distro: string): Promise<{ ok: true; sources: PackageSource[] } | { ok: false; error: string }>
  list(distro: string, source: PackageSource): Promise<{ ok: true; packages: PackageInfo[] } | { ok: false; error: string }>
  details(distro: string, source: PackageSource, pkg: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>
  remove(distro: string, source: PackageSource, pkg: string, location: string | null): Promise<number>
  runCommands(distro: string, text: string, stopOnError: boolean): Promise<number>
  /** Pakiety z nowsza wersja: nazwa -> najnowsza wersja. refresh odswieza indeks (apt update). */
  outdated(distro: string, source: PackageSource, refresh: boolean): Promise<{ ok: true; updates: Record<string, string> } | { ok: false; error: string }>
  update(distro: string, source: PackageSource, names: string[]): Promise<number>
  openTxt(): Promise<string | null>
  saveTxt(text: string, defaultName: string): Promise<boolean>
  onStep(cb: (id: number, index: number, state: StepState) => void): () => void
}

export interface CliTool {
  name: string
  path: string
  distro: string
  /** Udostepnione w Windows z tej dystrybucji. */
  shared: boolean
  /** Z jakiej dystrybucji jest teraz udostepnione (moze byc inna). */
  sharedFrom: string | null
  /** W Windows jest juz natywne polecenie o tej nazwie. */
  windowsConflict: boolean
}

export interface CliBridgeState {
  binDir: string
  inPath: boolean
  shims: { name: string; distro: string }[]
}

export interface CliBridgeApi {
  state(): Promise<CliBridgeState>
  detect(distro: string, extra: string[]): Promise<{ ok: true; tools: CliTool[] } | { ok: false; error: string }>
  share(name: string, distro: string): Promise<OpResult>
  unshare(name: string): Promise<OpResult>
  addToPath(): Promise<OpResult>
}

// ---------- Masowa instalacja pakietow ----------

/**
 * Pozycja do masowej instalacji. Pola debian/arch to nazwy pakietow oddzielone spacja:
 * "a|b" = pierwszy dostepny z listy, "a?" = opcjonalny (pomijany, gdy go nie ma w repozytoriach).
 */
export interface BulkItem {
  id: string
  name: string
  group: string
  desc?: string
  debian?: string
  arch?: string
  /** Pakiet npm instalowany globalnie (Node.js doinstaluje sie sam). */
  npm?: string
  /** Polecenie instalacji (bash). */
  script?: string
  /** Polecenie aktualizacji, gdy inne niz ponowna instalacja. */
  update?: string
  /** Uruchom script jako root. */
  root?: boolean
  /** Polecenie, ktore sprawdza, czy pozycja jest juz zainstalowana (np. "command -v uv"). */
  check?: string
  /** Pakiety potrzebne przed skryptem (te same nazwy w Debianie i Archu). */
  deps?: string
  /** Krok po instalacji uruchamiany jako root. $OMNITUX_USER to domyslny uzytkownik. */
  post?: string
  /** Link do pliku (.deb, .sh, .AppImage, .pkg.tar.zst albo inny). */
  url?: string
  custom?: boolean
}

/** missing: brak; installed: aktualne; update: jest nowsza wersja; present: jest, ale nie wiadomo, czy aktualne; unavailable: brak w repozytoriach. */
export type BulkStatus = 'missing' | 'installed' | 'update' | 'present' | 'unavailable'

export interface BulkCheck {
  status: BulkStatus
  version?: string
  latest?: string
  note?: string
}

export interface BulkCheckResult {
  distro: string
  family: 'debian' | 'arch' | null
  items: Record<string, BulkCheck>
  error?: string
}

export type BulkAction = 'install' | 'update'

export interface BulkPlan {
  distro: string
  items: { item: BulkItem; action: BulkAction }[]
}

export type BulkItemState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface BulkState {
  job: number
  running: boolean
  cancelled: boolean
  /** 0-100 */
  overall: number
  /** bajty na sekunde */
  speed: number
  /** Co sie teraz dzieje (np. odswiezanie listy pakietow). */
  phase: string
  distros: {
    name: string
    items: { id: string; name: string; action: BulkAction; state: BulkItemState; percent: number; error?: string }[]
  }[]
  log: string
}

export interface BulkApi {
  check(distros: string[], items: BulkItem[]): Promise<{ ok: true; results: BulkCheckResult[] } | { ok: false; error: string }>
  run(plans: BulkPlan[]): Promise<{ ok: true; job: number } | { ok: false; error: string }>
  cancel(job: number): Promise<void>
  loadCustom(): Promise<BulkItem[]>
  saveCustom(items: BulkItem[]): Promise<void>
  onState(cb: (s: BulkState) => void): () => void
}

// ---------- Centrum zadan ----------

export type TaskKind = 'move' | 'app-update' | 'iso-install' | 'disk-install' | 'disk-op' | 'download' | 'bulk' | 'desktop' | 'packages' | 'export' | 'import' | 'clone' | 'version' | 'plugin' | 'wsl-update'

export interface TaskInfo {
  id: number
  kind: TaskKind
  title: string
  distro?: string
  /** 0-100, -1 = nie wiadomo (pasek przesuwajacy sie) */
  percent: number
  /** np. „1,2 GB / 1,9 GB” */
  detail?: string
  /** bajty na sekunde */
  speed?: number
  /** Szacowany czas do konca biezacego kroku, w sekundach. */
  eta?: number
  /** np. „Krok 2 z 5 · Rozpakowanie” */
  step?: string
  cancellable: boolean
  risky: boolean
  state: 'running' | 'done' | 'failed' | 'cancelled'
  error?: string
  startedAt: number
}

export interface TasksApi {
  list(): Promise<TaskInfo[]>
  cancel(id: number): Promise<void>
  dismiss(id: number): Promise<void>
  onUpdate(cb: (list: TaskInfo[]) => void): () => void
}

/** Zasobnik: chowanie okna przy zamknieciu i zwalnianie go, gdy jest schowane. */
export interface TraySettings {
  tray: boolean
  eco: boolean
}

/** Domyslne ustawienia instalacji i aplikacji. Haslo zostaje w procesie glownym (zaszyfrowane przez Windows). */
export interface AppPrefs {
  distroFolder: string
  user: string
  hasPassword: boolean
  notify: boolean
  updateCheck: boolean
  updateTest: boolean
}

/** Gotowosc komputera na WSL 2. */
export interface WslReadiness {
  /** ready: gotowe; outdated: stare WSL bez "wsl --version"; reboot: czeka na restart Windows. */
  state: 'ready' | 'missing' | 'outdated' | 'reboot' | 'no-virtualization'
  version: string | null
  /** null = nie udalo sie sprawdzic. */
  virtualization: boolean | null
  vmPlatform: boolean | null
  rebootPending: boolean
}

export interface SetupApi {
  readiness(): Promise<WslReadiness>
  freeSpace(folder: string): Promise<number | null>
  /** Zadanie z dziennikiem; wynik w gui.onJobDone (reboot = potrzebny restart). */
  installWsl(): Promise<number>
  restart(): Promise<OpResult>
}

export interface UpdateInfo {
  version: string
  /** Wydanie testowe (pre-release). */
  test: boolean
  notes: string
  sizeBytes: number
  url: string
}
