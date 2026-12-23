import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import os from 'node:os'
import { net, type WebContents } from 'electron'
import type { DesktopEnv, DesktopMode, DesktopStatus, DesktopTool, OpResult } from '../shared/types'
import { RDP_PORT, startJob } from './gui'
import { log } from './log'
import { killLinux, wrapLinux } from './tasks'
import { LIVE_SOURCES } from './iso-scripts'
import { tr } from './i18n'

/**
 * Pelny pulpit Linuxa w kilku trybach (pomysl jak Win-KeX z Kali, ale dla kazdej dystrybucji):
 *  - window / fullscreen: serwer Xvnc w dystrybucji + TigerVNC Viewer w Windows,
 *  - wslg: Xwayland w trybie "rootful" (jedno okno z calym pulpitem) przez WSLg,
 *  - rdp: xrdp + Pulpit zdalny Windows (mstsc).
 * Sesja X (KDE, XFCE, GNOME…) jest ta sama we wszystkich trybach, zmienia sie tylko serwer X.
 */

const ENV = { ...process.env, WSL_UTF8: '1' }
const NAME_RE = /^[A-Za-z0-9._-]+$/
const dataDir = () => join(process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local'), 'OMNITUX')

const VIEWER = {
  url: 'https://downloads.sourceforge.net/project/tigervnc/stable/1.16.2/vncviewer64-1.16.2.exe',
  sha256: '58396d99556026da6b906c9ed51ad6cb5c840cc3fb65e53653c52ca5a80bfad9',
  file: 'vncviewer64-1.16.2.exe'
}

/**
 * Znane pulpity: id, nazwa, polecenie startu sesji, pakiety (Debian/Ubuntu i Arch).
 * Pierwszy pakiet z listy jest wymagany, reszta i "optional" sa dokladane, gdy repozytorium je ma.
 * Pulpity Wayland (wayland: true) dzialaja jako okno w WSLg (kompozytor zagniezdzony w Wayland z WSLg).
 */
export const DESKTOPS: { id: DesktopEnv; label: string; cmd: string; debian: string; arch: string; optional?: string; wayland?: boolean; run?: string }[] = [
  // Od Plasmy 6.4 sesja X11 to osobne pakiety (plasma-session-x11 / plasma-x11-session, kwin-x11). Bez nich nie ma startplasma-x11.
  { id: 'kde', label: 'KDE Plasma', cmd: 'startplasma-x11', debian: 'kde-plasma-desktop konsole dolphin', arch: 'plasma-desktop konsole dolphin', optional: 'plasma-session-x11 plasma-x11-session kwin-x11' },
  { id: 'xfce', label: 'XFCE', cmd: 'startxfce4', debian: 'xfce4 xfce4-goodies', arch: 'xfce4 xfce4-goodies' },
  { id: 'gnome', label: 'GNOME (X11)', cmd: 'gnome-session', debian: 'gnome-session gnome-shell gnome-terminal nautilus gnome-control-center', arch: 'gnome-shell gnome-session gnome-terminal nautilus gnome-control-center' },
  { id: 'mate', label: 'MATE', cmd: 'mate-session', debian: 'mate-desktop-environment-core', arch: 'mate mate-terminal' },
  { id: 'cinnamon', label: 'Cinnamon', cmd: 'cinnamon-session', debian: 'cinnamon-core', arch: 'cinnamon gnome-terminal' },
  { id: 'lxqt', label: 'LXQt', cmd: 'startlxqt', debian: 'lxqt-core qterminal', arch: 'lxqt breeze-icons' },
  { id: 'budgie', label: 'Budgie', cmd: 'budgie-desktop', debian: 'budgie-desktop gnome-terminal', arch: 'budgie-desktop gnome-terminal' },
  { id: 'lxde', label: 'LXDE', cmd: 'startlxde', debian: 'lxde-core lxterminal', arch: 'lxde lxterminal' },
  { id: 'i3', label: 'i3', cmd: 'i3', debian: 'i3 xterm', arch: 'i3-wm i3status dmenu xterm' },
  { id: 'openbox', label: 'Openbox', cmd: 'openbox-session', debian: 'openbox obconf tint2 xterm', arch: 'openbox obconf tint2 xterm' },
  { id: 'enlightenment', label: 'Enlightenment', cmd: 'enlightenment_start', debian: 'enlightenment terminology', arch: 'enlightenment terminology' },
  // Wayland
  { id: 'kde-wayland', label: 'KDE Plasma (Wayland)', cmd: 'startplasma-wayland', debian: 'kde-plasma-desktop konsole dolphin', arch: 'plasma-desktop konsole dolphin', optional: 'plasma-session-wayland kwin-wayland kwin', wayland: true },
  // Okno mutter-devkit (GNOME 49+) ma staly rozmiar startowy, ale rozciaga sie razem z rozdzielczoscia. --virtual-monitor dodalby drugi, niewidoczny ekran.
  { id: 'gnome-wayland', label: 'GNOME (Wayland)', cmd: 'gnome-shell', debian: 'gnome-shell gnome-session gnome-terminal nautilus', arch: 'gnome-shell gnome-session gnome-terminal nautilus', optional: 'mutter-dev-bin', wayland: true,
    run: 'if gnome-shell --help 2>&1 | grep -q -- --devkit; then exec gnome-shell --devkit --wayland; else MUTTER_DEBUG_DUMMY_MODE_SPECS=$OMX_SIZE exec gnome-shell --nested --wayland; fi' },
  { id: 'cosmic', label: 'COSMIC', cmd: 'start-cosmic', debian: 'cosmic-session cosmic-term cosmic-files', arch: 'cosmic-session cosmic-terminal cosmic-files', wayland: true },
  { id: 'niri', label: 'niri', cmd: 'niri', debian: 'niri foot fuzzel waybar', arch: 'niri foot fuzzel waybar', optional: 'xwayland-satellite', wayland: true },
  { id: 'hyprland', label: 'Hyprland', cmd: 'Hyprland', debian: 'hyprland kitty wofi waybar', arch: 'hyprland kitty wofi waybar', optional: 'xdg-desktop-portal-hyprland', wayland: true },
  { id: 'sway', label: 'Sway', cmd: 'sway', debian: 'sway foot wmenu swaybg', arch: 'sway foot wmenu swaybg', optional: 'suckless-tools dmenu', wayland: true },
  { id: 'wayfire', label: 'Wayfire', cmd: 'wayfire', debian: 'wayfire wf-shell foot', arch: 'wayfire wf-shell foot', optional: 'wlr-randr', wayland: true },
  { id: 'labwc', label: 'labwc', cmd: 'labwc', debian: 'labwc foot fuzzel', arch: 'labwc foot fuzzel', optional: 'wlr-randr', wayland: true },
  { id: 'river', label: 'river', cmd: 'river', debian: 'river foot', arch: 'river foot', optional: 'wlr-randr', wayland: true }
]

/** Pakiety dla trybow wyswietlania. */
const MODE_PKGS: Record<'debian' | 'arch', Record<DesktopTool, string>> = {
  debian: { vnc: 'tigervnc-standalone-server tigervnc-tools dbus-x11 x11-xserver-utils x11-utils', wslg: 'xwayland dbus-x11 x11-xserver-utils x11-utils', rdp: 'xrdp xorgxrdp dbus-x11', seamless: 'dbus-x11 x11-xserver-utils iproute2', wayland: 'dbus-x11 xwayland' },
  arch: { vnc: 'tigervnc xorg-xrandr xorg-xprop', wslg: 'xorg-xwayland xorg-xrandr xorg-xprop', rdp: '', seamless: 'xorg-xset iproute2', wayland: 'xorg-xwayland' }
}

function check(name: string) {
  if (!NAME_RE.test(name)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
}

function exec(args: string[], timeoutMs = 60000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn('wsl.exe', args, { windowsHide: true, env: ENV })
    let out = ''
    const t = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (d) => (out += String(d).replace(/\0/g, '')))
    child.stderr.on('data', (d) => (out += String(d).replace(/\0/g, '')))
    child.on('error', (e) => resolve({ code: 1, out: out + e.message }))
    child.on('close', (c) => {
      clearTimeout(t)
      resolve({ code: c ?? 1, out })
    })
  })
}

const STATUS_RAW = String.raw`
. /etc/os-release 2>/dev/null
echo "id=$ID"
echo "like=$ID_LIKE"
[ -d /mnt/wslg ] && echo "wslg=1"
for c in __CMDS__; do
  command -v $c >/dev/null 2>&1 || continue
  # Od Plasmy 6.4 startplasma-x11 bez kwin_x11 pokazuje czarny ekran.
  [ $c = startplasma-x11 ] && ! command -v kwin_x11 >/dev/null 2>&1 && continue
  echo "de=$c"
done
# GNOME 49 i nowsze nie maja juz sesji X11.
if command -v gnome-session >/dev/null 2>&1 && command -v gnome-shell >/dev/null 2>&1; then
  gv=$(gnome-shell --version 2>/dev/null | sed 's/[^0-9]*\([0-9]*\).*/\1/')
  [ "$gv" -lt 49 ] 2>/dev/null && echo "de=gnome-session"
fi
command -v xset >/dev/null 2>&1 && echo "xset=1"
(command -v Xvnc || command -v Xtigervnc) >/dev/null 2>&1 && command -v vncpasswd >/dev/null 2>&1 && echo "vnc=1"
command -v Xwayland >/dev/null 2>&1 && echo "xwayland=1"
command -v xrdp >/dev/null 2>&1 && echo "xrdp=1"
(command -v dbus-run-session || command -v dbus-launch) >/dev/null 2>&1 && echo "dbus=1"
grep -qs '^systemd=true' /etc/wsl.conf && echo "systemd=1"
# Pulpity z plikow sesji (te same, ktore pokazuje ekran logowania), np. wlasne pulpity dystrybucji.
for t in w x; do
  if [ $t = w ]; then dir=/usr/share/wayland-sessions; else dir=/usr/share/xsessions; fi
  for f in $dir/*.desktop; do
    [ -f "$f" ] || continue
    grep -qi '^NoDisplay=true' "$f" && continue
    n=$(sed -n 's/^Name=//p' "$f" | head -n1)
    e=$(sed -n 's/^Exec=//p' "$f" | head -n1)
    # Plik sesji bez zainstalowanego programu (zostaje po odinstalowaniu) nie jest pulpitem.
    command -v "$(echo "$e" | awk '{print $1}' | tr -d '"')" >/dev/null 2>&1 || continue
    echo "ses=$t|$(basename "$f")|$n|$e"
  done
done
`

const STATUS = STATUS_RAW.replace('__CMDS__', DESKTOPS.filter((d) => d.id !== 'gnome').map((d) => d.cmd).join(' '))

/** Inne nazwy polecen startu pulpitow, ktore mamy na liscie. */
const KNOWN_START_RE = /^(start-?)?(hyprland|sway|niri|wayfire|labwc|river|startplasma-.*|gnome-session|gnome-shell)$/i
const SESSION_FILE_RE = /^[A-Za-z0-9._+-]+\.desktop$/
/** Exec z pliku .desktop bez kodow %f, %U itp. */
const cleanExec = (e: string) => e.replace(/%[a-zA-Z%]/g, '').trim()

/** Pulpit z pliku sesji: polecenie czytamy w dystrybucji (nie ufamy danym z okna). */
async function sessionDesktop(name: string, id: string): Promise<(typeof DESKTOPS)[number] | null> {
  const m = id.match(/^session:([wx]):(.+)$/)
  if (!m || !SESSION_FILE_RE.test(m[2])) return null
  const dir = m[1] === 'w' ? '/usr/share/wayland-sessions' : '/usr/share/xsessions'
  const r = await exec(['-d', name, '--exec', 'sh', '-c', 'f="$1"; for k in Name Exec DesktopNames; do printf "%s\\n" "$(sed -n "s/^$k=//p" "$f" | head -n1)"; done', 'sh', `${dir}/${m[2]}`])
  const [label, execLine, names] = r.out.split(/\r?\n/)
  const cmdLine = cleanExec(execLine ?? '')
  if (!cmdLine || !/^[A-Za-z0-9._/+-]+$/.test(cmdLine.split(/\s+/)[0])) return null
  // DesktopNames (np. "swirl;sway;wlroots") -> XDG_CURRENT_DESKTOP, tak jak robi ekran logowania.
  const xdg = (names ?? '').trim().replace(/;+$/, '').replace(/;/g, ':')
  const env = /^[A-Za-z0-9:_-]+$/.test(xdg) ? `export XDG_CURRENT_DESKTOP=${xdg}; ` : ''
  return { id: id as DesktopEnv, label: label?.trim() || m[2], cmd: cmdLine.split(/\s+/)[0], debian: '', arch: '', wayland: m[1] === 'w', run: `${env}exec ${cmdLine}` }
}

export async function desktopStatus(name: string): Promise<{ ok: true; status: DesktopStatus } | { ok: false; error: string }> {
  check(name)
  const [r, u] = await Promise.all([exec(['-d', name, '-u', 'root', '--exec', 'sh', '-c', STATUS]), exec(['-d', name, '--exec', 'id', '-un'])])
  if (!r.out.includes('id=')) return { ok: false, error: r.out.trim() || tr('Nie udało się sprawdzić dystrybucji.') }
  const lines = r.out.split(/\r?\n/)
  const has = (k: string) => lines.includes(`${k}=1`)
  const val = (k: string) => lines.find((l) => l.startsWith(k + '='))?.slice(k.length + 1) ?? ''
  const cmds = lines.filter((l) => l.startsWith('de=')).map((l) => l.slice(3))
  const fam = `${val('id')} ${val('like')}`
  const family = /debian|ubuntu/.test(fam) ? 'debian' : /arch/.test(fam) ? 'arch' : 'other'
  const s = sessions.get(name)
  const known = DESKTOPS.filter((d) => cmds.includes(d.cmd)).map((d) => d.id)
  // Wykryte sesje, ktorych polecenie nie jest juz znanym pulpitem z listy.
  const knownCmds = new Set(DESKTOPS.map((d) => d.cmd))
  const sessionLabels: Record<string, string> = {}
  // Pulpit, z ktorym dystrybucja przyszla (pierwszy plik sesji): domyslny wybor, gdy uzytkownik nic nie wybral.
  let preferred: DesktopEnv | null = null
  for (const l of lines.filter((x) => x.startsWith('ses='))) {
    const [t, file, label, execLine] = l.slice(4).split('|')
    if (!SESSION_FILE_RE.test(file ?? '') || !execLine) continue
    // Polecenie bywa owiniete, np. "env X=1 gnome-session" albo "plasma-dbus-run-session-if-needed startplasma-wayland".
    const words = cleanExec(execLine).split(/\s+/).map((w) => w.split('/').pop() ?? '')
    const first = words.find((w) => knownCmds.has(w) || KNOWN_START_RE.test(w)) ?? words[0]
    const wanted = t === 'w' && first === 'gnome-session' ? 'gnome-shell' : /^start-?hyprland$/i.test(first) ? 'Hyprland' : first
    const knownDe = DESKTOPS.find((d) => d.cmd === wanted && known.includes(d.id) && !!d.wayland === (t === 'w'))
    if (knownCmds.has(first) || KNOWN_START_RE.test(first)) {
      if (!preferred && knownDe) preferred = knownDe.id
      continue
    }
    const sid = `session:${t}:${file}` as DesktopEnv
    sessionLabels[sid] = label || file.replace(/\.desktop$/, '')
    // Wlasny pulpit dystrybucji ma pierwszenstwo przed znanymi.
    if (!preferred || !preferred.startsWith('session:')) preferred = sid
  }
  return {
    ok: true,
    status: {
      family,
      defaultUser: u.out.trim().split(/\r?\n/)[0] || null,
      wslg: has('wslg'),
      desktops: [...known, ...(Object.keys(sessionLabels) as DesktopEnv[])],
      sessionLabels,
      preferred,
      tools: { vnc: has('vnc') && has('dbus'), wslg: has('xwayland') && has('dbus') && has('wslg'), rdp: has('xrdp') && family === 'debian', seamless: has('dbus') && has('xset'), wayland: has('dbus') && has('wslg') },
      vcxsrv: !!findVcxsrv(),
      viewer: existsSync(join(dataDir(), 'tools', VIEWER.file)),
      running: s ? { mode: s.mode, desktop: s.desktop, port: s.port } : null
    }
  }
}

/** Instaluje pulpit i/lub narzedzia trybu (jako root, z podgladem). */
export function installDesktopParts(sender: WebContents, name: string, family: 'debian' | 'arch', desktop: DesktopEnv | null, mode: DesktopTool | null): number {
  check(name)
  const de = desktop ? DESKTOPS.find((d) => d.id === desktop) : null
  if (desktop && !de) throw new Error(tr('Nieznany pulpit.'))
  if (mode && !MODE_PKGS[family][mode] && !de) throw new Error(mode === 'rdp' && family === 'arch' ? tr('Na Archu xrdp jest tylko w AUR. Użyj trybu Okno albo WSLg.') : tr('Nic do instalacji.'))
  const deList = de ? de[family].split(' ') : []
  const required = deList[0] ?? ''
  // Wszystko poza glownym pakietem pulpitu instalujemy tylko, gdy repozytorium to ma (rozne wydania maja rozne pakiety).
  const extras = [...deList.slice(1), ...(de?.optional ?? '').split(' '), ...(mode ? MODE_PKGS[family][mode].split(' ') : [])].filter(Boolean).join(' ')
  const has = family === 'debian' ? 'apt-cache show "$1" 2>/dev/null | grep -q "^Package:"' : 'pacman -Si "$1" >/dev/null 2>&1'
  const verify = de
    ? `command -v ${de.cmd} >/dev/null 2>&1 || { echo "Pakiety się zainstalowały, ale brakuje polecenia ${de.cmd}, którym startuje ${de.label}." >&2; exit 7; }; echo ">>> Gotowe: ${de.label}"`
    : 'echo ">>> Gotowe"'
  // Debian: wpisy "cdrom:" z obrazu live psuja apt-get update, a usuniete pakiety live zostawiaja zaleznosci do naprawy.
  // Arch: pelne -Syu, bo doinstalowanie nowego pulpitu do starych bibliotek z ISO konczy sie pulpitem, ktory nie startuje.
  const net = 'getent hosts deb.debian.org archlinux.org >/dev/null 2>&1 || { echo "Brak internetu w tej dystrybucji. Sprawdź sieć WSL (pomaga wsl --shutdown) i spróbuj ponownie." >&2; exit 6; }'
  const head =
    family === 'debian'
      ? `set -e; export DEBIAN_FRONTEND=noninteractive
${net}
${LIVE_SOURCES}
APT="apt-get -o DPkg::Lock::Timeout=180 -o Acquire::Retries=3"
echo ">>> apt-get update"; $APT update || echo "Część źródeł pakietów nie odpowiada, próbuję dalej."
echo ">>> Naprawa niedokończonych instalacji"; dpkg --configure -a; $APT install -y -f`
      : `set -e
${net}
pgrep -x pacman >/dev/null 2>&1 || rm -f /var/lib/pacman/db.lck
echo ">>> pacman -Sy"; pacman -Sy --noconfirm; pacman -S --noconfirm --needed archlinux-keyring || true`
  const inst =
    family === 'debian'
      ? `ex=""; apt-cache show acpi-support >/dev/null 2>&1 && ex="acpi-support-"; $APT install -y $pk $ex`
      : 'pacman -Su --noconfirm --needed $pk'
  // acpi-support potrafi zawiesic dystrybucje w WSL (microsoft/WSL#10059), wiec go wykluczamy.
  const script = `${head}
has() { ${has}; }
pk=""
${required ? `if has ${required}; then pk="${required}"; else echo "Pakietu ${required} (${de!.label}) nie ma w repozytoriach tej dystrybucji. Wybierz inny pulpit albo nowsze wydanie." >&2; exit 8; fi` : ''}
for p in ${extras}; do has "$p" && pk="$pk $p"; done
[ -n "$pk" ] || { echo "Nic do instalacji." >&2; exit 9; }
echo ">>> Instalacja:$pk"
${inst}
${de?.id === 'gnome' ? `gv=$(gnome-shell --version 2>/dev/null | sed 's/[^0-9]*\\([0-9]*\\).*/\\1/'); [ "$gv" -lt 49 ] 2>/dev/null || { echo "GNOME $gv nie ma już sesji X11. Wybierz GNOME (Wayland)." >&2; exit 7; }` : ''}
${mode === 'rdp' && family === 'debian' ? `sed -i 's/^port=3389$/port=${RDP_PORT}/' /etc/xrdp/xrdp.ini; adduser xrdp ssl-cert >/dev/null 2>&1 || true` : ''}
${verify}`
  return startJob(sender, 'wsl.exe', ['-d', name, '-u', 'root', '--exec', 'sh', '-c', script], { kind: 'desktop', title: de ? tr('Instalacja pulpitu {0}', de.label) : tr('Instalacja składników pulpitu'), distro: name })
}

// ---------- Pobieranie ----------

/**
 * SourceForge dla przegladarek (takze Electron) zwraca strone HTML z odliczaniem zamiast pliku.
 * Narzedzia typu wget dostaja od razu plik, dlatego udajemy wget. Suma SHA-256 nadal jest sprawdzana.
 */
async function downloadBinary(url: string, sha256: string, label: string): Promise<Buffer> {
  const headers = { 'User-Agent': 'Wget/1.21.4', Accept: '*/*' }
  const get = async (f: typeof fetch) => {
    const res = await f(url, { headers, redirect: 'follow' })
    if (!res.ok) throw new Error(tr('Nie udało się pobrać {0} ({1}).', label, res.status))
    return Buffer.from(await res.arrayBuffer())
  }
  // Najpierw siec Electrona (uzywa proxy z systemu); gdy mimo to przyjdzie HTML, zwykly fetch z Node.
  let buf = await get(net.fetch as unknown as typeof fetch)
  if (buf.subarray(0, 2).toString('latin1') !== 'MZ') buf = await get(globalThis.fetch)
  if (buf.subarray(0, 2).toString('latin1') !== 'MZ') throw new Error(tr('Serwer zwrócił stronę zamiast pliku {0}. Spróbuj ponownie za chwilę.', label))
  if (createHash('sha256').update(buf).digest('hex') !== sha256) throw new Error(tr('Suma SHA-256 pobranego {0} się nie zgadza.', label))
  return buf
}

// ---------- Przegladarka VNC (TigerVNC) ----------

async function ensureViewer(): Promise<string> {
  const dir = join(dataDir(), 'tools')
  const exe = join(dir, VIEWER.file)
  if (existsSync(exe)) return exe
  const buf = await downloadBinary(VIEWER.url, VIEWER.sha256, 'TigerVNC Viewer')
  await mkdir(dir, { recursive: true })
  await writeFile(exe, buf)
  return exe
}

export async function downloadViewer(): Promise<OpResult> {
  await ensureViewer()
  return { ok: true }
}

// ---------- VcXsrv (tryb bezszwowy) ----------

const VCXSRV = {
  url: 'https://downloads.sourceforge.net/project/vcxsrv/vcxsrv/21.1.10/vcxsrv-64.21.1.10.0.installer.exe',
  sha256: 'f0bdc3f17a2a4c09172c7d0f9dd6b2b3f95b1fdbb2794bd8ffda474c636cced3'
}
const VCX_DISPLAY = 9

function findVcxsrv(): string | null {
  const c = [join(dataDir(), 'vcxsrv', 'vcxsrv.exe'), join(process.env.ProgramFiles || 'C:\\Program Files', 'VcXsrv', 'vcxsrv.exe')]
  return c.find((p) => existsSync(p)) ?? null
}

function runWin(file: string, args: string[], timeoutMs = 120000): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { windowsHide: true })
    const t = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', () => resolve(1))
    child.on('close', (c) => {
      clearTimeout(t)
      resolve(c ?? 1)
    })
  })
}

/** Pobiera instalator VcXsrv (ok. 40 MB), sprawdza SHA-256 i instaluje po cichu do %LOCALAPPDATA%\OMNITUX\vcxsrv. */
async function ensureVcxsrv(): Promise<string> {
  const found = findVcxsrv()
  if (found) return found
  const buf = await downloadBinary(VCXSRV.url, VCXSRV.sha256, 'VcXsrv')
  const setup = join(dataDir(), 'vcxsrv-setup.exe')
  await mkdir(dataDir(), { recursive: true })
  await writeFile(setup, buf)
  // NSIS: /S = po cichu, /D = folder (musi byc ostatni, bez cudzyslowow).
  await runWin(setup, ['/S', `/D=${join(dataDir(), 'vcxsrv')}`])
  await rm(setup, { force: true })
  const exe = findVcxsrv()
  if (!exe) throw new Error(tr('Instalacja VcXsrv nie powiodła się.'))
  return exe
}

/** Regula zapory: VcXsrv przyjmuje polaczenia tylko z sieci WSL. */
async function allowVcxsrv(exe: string, subnet: string) {
  await runWin('netsh.exe', ['advfirewall', 'firewall', 'delete', 'rule', 'name=OMNITUX VcXsrv'], 20000)
  await runWin('netsh.exe', ['advfirewall', 'firewall', 'add', 'rule', 'name=OMNITUX VcXsrv', 'dir=in', 'action=allow', `program=${exe}`, `remoteip=${subnet}`, 'enable=yes'], 20000)
}

let vcxsrvProc: ChildProcess | null = null

/** Adres sieci z adresu IP i dlugosci maski, np. 172.20.5.9/20 -> 172.20.0.0. */
export function networkOf(ip: string, bits: number) {
  const n = ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  const net = (n & mask) >>> 0
  return [24, 16, 8, 0].map((sh) => (net >>> sh) & 255).join('.')
}

// ---------- Sesje ----------

/**
 * WSLg montuje /tmp/.X11-unix tylko do odczytu, wiec inny serwer X nie utworzy tam gniazda.
 * Odmontowujemy, tworzymy katalog na nowo i zostawiamy link do X0 z WSLg, zeby aplikacje WSLg dalej dzialaly.
 */
const PREP_ROOT = String.raw`
if grep -qs " /tmp/.X11-unix " /proc/mounts; then umount /tmp/.X11-unix 2>/dev/null || umount -l /tmp/.X11-unix; fi
mkdir -p /tmp/.X11-unix
chmod 1777 /tmp/.X11-unix
[ -S /mnt/wslg/.X11-unix/X0 ] && [ ! -e /tmp/.X11-unix/X0 ] && ln -s /mnt/wslg/.X11-unix/X0 /tmp/.X11-unix/X0
# Blokady ekranow po nieczystym zamknieciu (serwer X juz nie dziala).
for l in /tmp/.X[1-9]*-lock; do
  [ -f "$l" ] || continue
  p=$(tr -d ' ' < "$l")
  [ -n "$p" ] && [ -d "/proc/$p" ] && continue
  rm -f "$l" "/tmp/.X11-unix/X$(basename "$l" | sed 's/^\.X\([0-9]*\)-lock$/\1/')" 2>/dev/null
done
# Dostep do GPU (/dev/dri): domyslny uzytkownik w grupach video i render (np. Arch tego nie robi, a Hyprland i glamor tego wymagaja).
U=$(sed -n 's/^default *= *//p' /etc/wsl.conf 2>/dev/null | head -n1)
[ -n "$U" ] || U=$(getent passwd 1000 | cut -d: -f1)
if [ -n "$U" ]; then
  for g in video render; do
    getent group $g >/dev/null 2>&1 || continue
    id -nG "$U" 2>/dev/null | tr ' ' '\n' | grep -qx $g && continue
    usermod -aG $g "$U" 2>/dev/null || gpasswd -a "$U" $g >/dev/null 2>&1 || true
  done
fi
true
`

/**
 * Sesja jako domyslny uzytkownik. $1 = tryb (vnc|wslg), $2 = szer., $3 = wys., $4 = polecenie pulpitu, $5 = szer. okna w trybie wl.
 * Wypisuje "@@PASS <hex>" (haslo VNC w formacie vncpasswd), "@@READY <port>", a konczy sie razem z pulpitem.
 */
const SESSION = String.raw`
MODE=$1; W=$2; H=$3; DE=$4; WW=$5
CFG=$HOME/.config/omnitux
mkdir -p "$CFG"
D=""
[ "$MODE" = ext ] && D=0
[ -n "$D" ] || for n in $(seq 1 30); do
  [ -e /tmp/.X11-unix/X$n ] && continue
  [ -e /tmp/.X$n-lock ] && continue
  if command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ":$((5900 + n)) "; then continue; fi
  D=$n; break
done
[ -n "$D" ] || { echo "Brak wolnego numeru ekranu X."; exit 2; }

command -v "$DE" >/dev/null 2>&1 || { echo "Brak pulpitu: $DE"; exit 2; }
# Wlasna magistrala D-Bus: dbus-run-session jest prawie wszedzie, dbus-launch bywa osobnym pakietem.
run_de() {
  unset DBUS_SESSION_BUS_ADDRESS
  if command -v dbus-run-session >/dev/null 2>&1; then exec dbus-run-session -- sh -c "$1"; else exec dbus-launch --exit-with-session sh -c "$1"; fi
}
command -v dbus-run-session >/dev/null 2>&1 || command -v dbus-launch >/dev/null 2>&1 || { echo "Brak D-Bus (pakiet dbus-x11 albo dbus)."; exit 2; }
# Renderowanie programowe: gdy sterownik GPU w WSL zawodzi.
soft() { export LIBGL_ALWAYS_SOFTWARE=1 GALLIUM_DRIVER=llvmpipe QT_QUICK_BACKEND=software WLR_RENDERER=pixman; [ "$MODE" = wl ] && export KWIN_COMPOSE=Q || export KWIN_COMPOSE=N; }
[ -n "$PULSE_SERVER" ] || { [ -S /mnt/wslg/PulseServer ] && export PULSE_SERVER=unix:/mnt/wslg/PulseServer; }

# Folder z gniazdem Wayland. systemd potrafi zaslonic /run/user/UID, w ktorym WSLg zostawil gniazdo (znany blad WSL).
wslg_runtime() {
  [ -n "$WAYLAND_DISPLAY" ] || export WAYLAND_DISPLAY=wayland-0
  [ -n "$XDG_RUNTIME_DIR" ] && [ -w "$XDG_RUNTIME_DIR" ] || export XDG_RUNTIME_DIR=$(private_runtime)
  [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ] || { [ -S /mnt/wslg/runtime-dir/wayland-0 ] && ln -sf /mnt/wslg/runtime-dir/wayland-0 "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY"; }
  [ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]
}
private_runtime() {
  d=/tmp/omnitux-run-$(id -u)
  mkdir -m 700 "$d" 2>/dev/null
  [ -O "$d" ] && [ -w "$d" ] || d=$(mktemp -d /tmp/omnitux-run-XXXXXX)
  chmod 700 "$d"
  echo "$d"
}
# Czy pulpit przezyl podana liczbe polsekund.
alive() { n=0; while [ $n -lt "$1" ]; do kill -0 $DP 2>/dev/null || return 1; sleep 0.5; n=$((n + 1)); done; return 0; }

# KWin (od Plasmy 6.6) wymaga od kompozytora wp_single_pixel_buffer_manager_v1, a WSLg go nie ma i KWin od razu pada.
# Dlatego okno Plasmy idzie przez X11 z WSLg; w srodku dalej dziala sesja Wayland.
KDE=""
kde_host() {
  [ -S /tmp/.X11-unix/X0 ] || return 0
  KDE=1
  export DISPLAY=:0
  unset WAYLAND_DISPLAY
  # startplasma-wayland nie przekazuje rozmiaru okna (domyslnie 1024x768), wiec dopisuje go nakladka na kwin_wayland.
  real=$(command -v kwin_wayland) || return 0
  mkdir -p "$CFG/bin"
  printf '#!/bin/sh\nexec %s --width %s --height %s "$@"\n' "$real" "$WW" "$H" > "$CFG/bin/kwin_wayland"
  chmod +x "$CFG/bin/kwin_wayland"
  export PATH="$CFG/bin:$PATH"
}
# Kompozytory wlroots: okno przez X11 z WSLg ma pasek tytulu i da sie je rozciagac myszka (przez Wayland WSLg nie rysuje ramki).
WLR=""
wlr_host() {
  [ -S /tmp/.X11-unix/X0 ] || return 0
  WLR=1
  export DISPLAY=:0 WLR_BACKENDS=x11
  unset WAYLAND_DISPLAY
}
# Rozmiar okna wlroots ustawia sie dopiero w dzialajacym kompozytorze (domyslnie 1024x768).
wlr_size() {
  if [ "$DE" = sway ]; then
    s1=$(ls -t "$XDG_RUNTIME_DIR"/sway-ipc.* 2>/dev/null | head -n1)
    [ -n "$s1" ] && SWAYSOCK=$s1 timeout 5 swaymsg -- output '*' mode --custom "$WW"x"$H"
  elif command -v wlr-randr >/dev/null 2>&1; then
    w1=$(ls -t "$XDG_RUNTIME_DIR" 2>/dev/null | grep -E '^wayland-[0-9]+$' | grep -vx "$HOST_WL" | head -n1)
    [ -n "$w1" ] || return 0
    o1=$(WAYLAND_DISPLAY=$w1 timeout 5 wlr-randr 2>/dev/null | awk '/^[^ ]/ {print $1; exit}')
    [ -n "$o1" ] && WAYLAND_DISPLAY=$w1 timeout 5 wlr-randr --output "$o1" --custom-mode "$WW"x"$H"
  fi
}
# Plasma: sam proces sesji zyje takze wtedy, gdy KWin pada w kolko. Gotowe, gdy ten sam KWin i plasmashell dzialaja 3 s.
wl_ready() {
  [ -n "$KDE" ] && command -v pgrep >/dev/null 2>&1 || { alive 10; return; }
  n1=0
  while [ $n1 -lt 7 ]; do
    k=$(pgrep -u "$(id -u)" -x kwin_wayland | head -n1)
    alive 6 || return 1
    [ -n "$k" ] && kill -0 "$k" 2>/dev/null && pgrep -u "$(id -u)" -x plasmashell >/dev/null && return 0
    n1=$((n1 + 1))
  done
  [ -n "$k" ] && kill -0 "$k" 2>/dev/null
}

if [ "$MODE" = wl ]; then
  # Kompozytor Wayland jako okno w WSLg (zagniezdzony). $W = polecenie startu (sh).
  wslg_runtime || { echo "Nie widzę Wayland z WSLg. Zaktualizuj WSL („wsl --update”)."; exit 2; }
  unset DISPLAY
  export XDG_SESSION_TYPE=wayland WLR_NO_HARDWARE_CURSORS=1
  HOST_WL=$WAYLAND_DISPLAY
  export OMX_SIZE="$WW"x"$H"
  case "$W" in *startplasma-wayland*) kde_host ;; esac
  case "$DE" in sway|labwc|wayfire|river) wlr_host ;; esac
  ( run_de "$W" ) > "$CFG/session.log" 2>&1 &
  DP=$!
  if ! wl_ready; then
    echo "Pierwsza próba nie wyszła, ponawiam z renderowaniem programowym."
    cp "$CFG/session.log" "$CFG/session-gpu.log" 2>/dev/null
    kill $DP 2>/dev/null && sleep 2
    # Druga proba kompozytora wlroots idzie juz zwyklym Waylandem z WSLg.
    [ -n "$WLR" ] && { unset DISPLAY WLR_BACKENDS; export WAYLAND_DISPLAY=$HOST_WL; }
    soft
    ( run_de "$W" ) > "$CFG/session.log" 2>&1 &
    DP=$!
    if ! wl_ready; then
      echo "Pulpit nie wystartował:"
      tail -n 12 "$CFG/session.log"
      case "$DE" in [Hh]yprland) echo "Hyprland potrzebuje karty graficznej, której WSL mu nie udostępnia. Podobnie działa Sway." ;; esac
      exit 5
    fi
  fi
  case "$DE" in sway|labwc|wayfire|river) wlr_size >> "$CFG/session.log" 2>&1 ;; esac
  echo "@@READY 0 0"
  wait $DP
  echo "Pulpit zakończył działanie:"
  tail -n 15 "$CFG/session.log"
  exit 0
fi
if [ "$MODE" = ext ]; then
  # Serwer X w Windows (VcXsrv). Najpierw localhost (siec "mirrored"), potem brama NAT WSL.
  XD=""
  for host in 127.0.0.1 $(ip route show default 2>/dev/null | awk '{print $3; exit}'); do
    if timeout 2 xset -display "$host:$W" q >/dev/null 2>&1; then XD="$host:$W"; break; fi
  done
  [ -n "$XD" ] || { echo "Nie mogę połączyć się z VcXsrv. Sprawdź zaporę Windows."; exit 4; }
  echo "@@READY 0 0"
  export DISPLAY=$XD
  unset WAYLAND_DISPLAY
  export XDG_SESSION_TYPE=x11
  case "$DE" in
    startxfce4) PANEL="xfsettingsd & exec xfce4-panel" ; export XDG_CURRENT_DESKTOP=XFCE ;;
    startlxqt) PANEL="exec lxqt-panel" ; export XDG_CURRENT_DESKTOP=LXQt ;;
    mate-session) PANEL="exec mate-panel" ; export XDG_CURRENT_DESKTOP=MATE ;;
    *) echo "Tryb bezszwowy działa z panelem XFCE, LXQt albo MATE."; exit 2 ;;
  esac
  export XDG_RUNTIME_DIR=$(private_runtime) GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb
  ( run_de "$PANEL" ) > "$CFG/session.log" 2>&1
  echo "Panel zakończył działanie."
  exit 0
fi
if [ "$MODE" = vnc ]; then
  XV=$(command -v Xvnc || command -v Xtigervnc) || { echo "Brak serwera Xvnc (TigerVNC)."; exit 2; }
  if [ ! -s "$CFG/vncpasswd" ]; then
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | head -c 8 | vncpasswd -f > "$CFG/vncpasswd"
    chmod 600 "$CFG/vncpasswd"
  fi
  echo "@@PASS $(od -An -tx1 "$CFG/vncpasswd" | tr -d ' \n')"
  "$XV" :$D -geometry "$W"x"$H" -depth 24 -rfbport $((5900 + D)) -rfbauth "$CFG/vncpasswd" -SecurityTypes VncAuth -localhost 0 -AlwaysShared -desktop "$WSL_DISTRO_NAME" > "$CFG/xserver.log" 2>&1 &
  XPID=$!
  PORT=$((5900 + D))
else
  wslg_runtime || { echo "Nie widzę Wayland z WSLg. Zaktualizuj WSL („wsl --update”)."; exit 2; }
  # -shm: bez akceleracji glamor, ktora w WSLg potrafi dac czarne okno (np. KDE).
  XO=""
  for o in -decorate -shm; do Xwayland -help 2>&1 | grep -q -- "$o" && XO="$XO $o"; done
  Xwayland :$D -geometry "$W"x"$H" $XO -noreset > "$CFG/xserver.log" 2>&1 &
  XPID=$!
  PORT=0
fi
echo "$XPID" > "$CFG/xserver-$D.pid"
for i in $(seq 1 50); do
  [ -S /tmp/.X11-unix/X$D ] && break
  kill -0 $XPID 2>/dev/null || { echo "Serwer X się nie uruchomił:"; tail -n 20 "$CFG/xserver.log"; exit 3; }
  sleep 0.2
done
export DISPLAY=:$D
# Wlasny folder uruchomieniowy bez gniazda Wayland z WSLg: inaczej programy pulpitu otwieraja sie poza nim, w oknach Windows.
unset WAYLAND_DISPLAY
export XDG_RUNTIME_DIR=$(private_runtime) XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb
case "$DE" in
  startplasma-x11) export XDG_CURRENT_DESKTOP=KDE KDE_FULL_SESSION=true ;;
  gnome-session) export XDG_CURRENT_DESKTOP=GNOME GNOME_SHELL_SESSION_MODE= XDG_SESSION_DESKTOP=gnome ;;
  startxfce4) export XDG_CURRENT_DESKTOP=XFCE ;;
  mate-session) export XDG_CURRENT_DESKTOP=MATE ;;
  cinnamon-session) export XDG_CURRENT_DESKTOP=X-Cinnamon ;;
  startlxqt) export XDG_CURRENT_DESKTOP=LXQt ;;
  budgie-desktop) export XDG_CURRENT_DESKTOP=Budgie:GNOME ;;
  startlxde) export XDG_CURRENT_DESKTOP=LXDE ;;
  i3) export XDG_CURRENT_DESKTOP=i3 ;;
  openbox-session) export XDG_CURRENT_DESKTOP=Openbox ;;
  enlightenment_start) export XDG_CURRENT_DESKTOP=Enlightenment ;;
esac
# Gotowe dopiero, gdy dziala menedzer okien: okno nie otwiera sie wtedy na czarnym ekranie.
wm_ready() {
  command -v xprop >/dev/null 2>&1 || { alive 8; return; }
  n0=0
  while [ $n0 -lt 40 ]; do
    alive 1 || return 1
    timeout 2 xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null | grep -q 'window id' && { alive 3; return; }
    n0=$((n0 + 1))
  done
  return 0
}
( run_de "exec $DE" ) > "$CFG/session.log" 2>&1 &
DP=$!
if ! wm_ready; then
  echo "Pierwsza próba nie wyszła, ponawiam z renderowaniem programowym."
  cp "$CFG/session.log" "$CFG/session-gpu.log" 2>/dev/null
  soft
  ( run_de "exec $DE" ) > "$CFG/session.log" 2>&1 &
  DP=$!
  if ! wm_ready; then
    echo "Pulpit nie wystartował:"
    tail -n 12 "$CFG/session.log"
    kill $XPID 2>/dev/null
    rm -f "$CFG/xserver-$D.pid"
    exit 5
  fi
fi
echo "@@READY $PORT $D"
wait $DP
echo "Pulpit zakończył działanie."
kill $XPID 2>/dev/null
rm -f "$CFG/xserver-$D.pid"
`

interface Session {
  mode: DesktopMode
  desktop: DesktopEnv
  port: number
  display: number
  child: ChildProcess | null
}
const sessions = new Map<string, Session>()

function passFile(name: string) {
  return join(dataDir(), 'vnc', `${name}.passwd`)
}

function openViewer(exe: string, name: string, port: number, fullscreen: boolean) {
  const args = ['-passwd', passFile(name), `localhost::${port}`, '-RemoteResize=1', '-Shared=1']
  if (fullscreen) args.push('-FullScreen=1')
  spawn(exe, args, { detached: true, stdio: 'ignore' }).unref()
}

/** Uruchamia pulpit w wybranym trybie. Gdy sesja VNC juz dziala, tylko otwiera przegladarke. */
export async function startDesktop(name: string, mode: DesktopMode, desktop: DesktopEnv, width: number, height: number): Promise<OpResult> {
  check(name)
  const de = desktop.startsWith('session:') ? await sessionDesktop(name, desktop) : DESKTOPS.find((d) => d.id === desktop)
  if (!de) throw new Error(tr('Nieznany pulpit.'))
  const w = Math.max(800, Math.min(7680, Math.round(width) || 1600))
  const h = Math.max(600, Math.min(4320, Math.round(height) || 900))
  const cur = sessions.get(name)
  if (de.wayland && mode !== 'wslg') return { ok: false, error: tr('{0} to pulpit Wayland. Działa tylko w trybie WSLg.', de.label) }

  if (mode === 'rdp') {
    // ~/.xsession mowi xrdp, ktory pulpit uruchomic.
    const r = await exec(['-d', name, '--exec', 'sh', '-c', `printf '%s\\n' 'unset WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS' 'export XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 QT_QPA_PLATFORM=xcb' 'exec dbus-run-session -- ${de.cmd}' > "$HOME/.xsession"; chmod +x "$HOME/.xsession"`])
    if (r.code !== 0) return { ok: false, error: r.out.trim() || tr('Nie udało się zapisać ~/.xsession.') }
    const start = await exec(['-d', name, '-u', 'root', '--exec', 'sh', '-c', 'if [ -d /run/systemd/system ]; then systemctl restart xrdp; else service xrdp restart; fi'])
    if (start.code !== 0) return { ok: false, error: start.out.trim() || tr('Nie udało się uruchomić serwera xrdp.') }
    if (!cur) {
      const child = spawn('wsl.exe', ['-d', name, '--exec', 'sleep', 'infinity'], { windowsHide: true, env: ENV })
      child.on('exit', () => sessions.get(name)?.child === child && sessions.delete(name))
      sessions.set(name, { mode, desktop, port: RDP_PORT, display: 0, child })
    }
    await new Promise((r) => setTimeout(r, 1500))
    spawn('mstsc.exe', [`/v:localhost:${RDP_PORT}`], { detached: true, stdio: 'ignore' }).unref()
    return { ok: true }
  }

  if (mode === 'seamless') {
    if (cur) return { ok: false, error: tr('Pulpit już działa. Najpierw go zatrzymaj.') }
    if (!['xfce', 'lxqt', 'mate'].includes(desktop)) return { ok: false, error: tr('Tryb bezszwowy działa z panelem XFCE, LXQt albo MATE.') }
    const vcx = await ensureVcxsrv()
    const ip = await exec(['-d', name, '--exec', 'sh', '-c', "ip -4 -o addr show eth0 2>/dev/null | awk '{print $4; exit}'"])
    const cidr = ip.out.trim().match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/)
    await allowVcxsrv(vcx, cidr ? `${networkOf(cidr[1], Number(cidr[2]))}/${cidr[2]},127.0.0.1` : 'LocalSubnet')
    if (!vcxsrvProc || vcxsrvProc.exitCode !== null) {
      vcxsrvProc = spawn(vcx, [`:${VCX_DISPLAY}`, '-multiwindow', '-clipboard', '-wgl', '-ac', '-nolisten', 'inet6'], { detached: true, stdio: 'ignore' })
      vcxsrvProc.on('exit', () => (vcxsrvProc = null))
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
  const exe = mode === 'window' || mode === 'fullscreen' ? await ensureViewer() : null
  if (cur && cur.child && (cur.mode === 'window' || cur.mode === 'fullscreen') && exe) {
    // Sesja VNC juz dziala: tylko kolejne okno przegladarki (jak "kex --win" drugi raz).
    openViewer(exe, name, cur.port, mode === 'fullscreen')
    cur.mode = mode
    return { ok: true }
  }
  if (cur) return { ok: false, error: tr('Pulpit już działa w innym trybie. Najpierw go zatrzymaj.') }

  const prep = await exec(['-d', name, '-u', 'root', '--exec', 'sh', '-c', PREP_ROOT])
  if (prep.code !== 0) log('desktop prep', name, prep.out)

  const xmode = de.wayland ? 'wl' : mode === 'wslg' ? 'wslg' : mode === 'seamless' ? 'ext' : 'vnc'
  // W trybie "ext" drugi argument to numer ekranu VcXsrv, w trybie "wl" polecenie startu kompozytora.
  const arg2 = de.wayland ? (de.run ?? `exec ${de.cmd}`) : mode === 'seamless' ? String(VCX_DISPLAY) : String(w)
  // Wlasna grupa procesow (setsid): Zatrzymaj pulpit konczy cala sesje, takze kompozytor Wayland bez serwera X.
  const child = spawn('wsl.exe', wrapLinux(['-d', name, '--exec', 'sh', '-c', SESSION, 'sh', xmode, arg2, String(h), de.cmd, String(w)], 'desk'), { windowsHide: true, env: ENV })
  let out = ''
  return new Promise<OpResult>((resolve) => {
    let done = false
    const finish = (r: OpResult) => {
      if (done) return
      done = true
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, error: tr('Pulpit nie wystartował w ciągu minuty.\n') + out.slice(-1500) }), 60000)
    const onData = async (d: Buffer) => {
      out += String(d).replace(/\0/g, '')
      if (out.length > 50000) out = out.slice(-20000)
      const pass = out.match(/@@PASS ([0-9a-f]{16})/)
      const ready = out.match(/@@READY (\d+) (\d+)/)
      if (ready && !done) {
        clearTimeout(timer)
        const port = Number(ready[1])
        sessions.set(name, { mode, desktop, port, display: Number(ready[2]), child })
        if (exe && pass) {
          await mkdir(join(dataDir(), 'vnc'), { recursive: true })
          await writeFile(passFile(name), Buffer.from(pass[1], 'hex'))
          setTimeout(() => openViewer(exe, name, port, mode === 'fullscreen'), 500)
        }
        finish({ ok: true })
      }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('error', (e) => finish({ ok: false, error: e.message }))
    child.on('close', (code) => {
      clearTimeout(timer)
      if (sessions.get(name)?.child === child) sessions.delete(name)
      log('desktop session end', name, code, out.slice(-500))
      finish({ ok: false, error: out.replace(/@@\w+ .*\n?/g, '').trim().slice(-1500) || tr('Sesja zakończyła się kodem {0}', code) })
    })
  })
}

/** Koncowki dziennikow ostatniej sesji: pulpit, pierwsza proba (GPU) i serwer X. */
export async function desktopLog(name: string): Promise<{ ok: true; text: string }> {
  check(name)
  const r = await exec(['-d', name, '--exec', 'sh', '-c', 'cd "$HOME/.config/omnitux" 2>/dev/null || exit 0; for f in session.log session-gpu.log xserver.log; do [ -s $f ] && { echo "== $f"; tail -n 60 $f; }; done; true'])
  return { ok: true, text: r.out.trim() }
}

const STOP = String.raw`
CFG=$HOME/.config/omnitux
for f in "$CFG"/xserver-*.pid; do
  [ -f "$f" ] || continue
  kill $(cat "$f") 2>/dev/null
  rm -f "$f"
done
true
`

export async function stopDesktop(name: string): Promise<OpResult> {
  check(name)
  const s = sessions.get(name)
  if (s?.mode === 'rdp') await exec(['-d', name, '-u', 'root', '--exec', 'sh', '-c', '(command -v systemctl >/dev/null && systemctl stop xrdp xrdp-sesman) || service xrdp stop'])
  else {
    await exec(['-d', name, '--exec', 'sh', '-c', STOP])
    await killLinux(name, 'desk')
  }
  s?.child?.kill()
  sessions.delete(name)
  if (s?.mode === 'seamless' && ![...sessions.values()].some((x) => x.mode === 'seamless')) {
    vcxsrvProc?.kill()
    vcxsrvProc = null
  }
  return { ok: true }
}

export function stopAllDesktops() {
  for (const s of sessions.values()) s.child?.kill()
  sessions.clear()
  vcxsrvProc?.kill()
}

