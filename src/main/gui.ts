import { execFile, spawn, type ChildProcess } from 'node:child_process'
import type { WebContents } from 'electron'
import type { GuiStatus, OpResult } from '../shared/types'
import { log } from './log'
import { tr } from './i18n'
import { isCancelled, killLinux, taskSender, wrapLinux, type TaskMeta } from './tasks'

const ENV = { ...process.env, WSL_UTF8: '1' }
const NAME_RE = /^[A-Za-z0-9._-]+$/
export const RDP_PORT = 3390

function check(name: string) {
  if (!NAME_RE.test(name)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
}

function run(args: string[], timeoutMs = 60000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile('wsl.exe', args, { timeout: timeoutMs, windowsHide: true, env: ENV, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      const out = (String(stdout ?? '') + String(stderr ?? '')).replace(/\0/g, '')
      resolve({ code: error ? 1 : 0, out })
    })
  })
}

const STATUS_SCRIPT = `
. /etc/os-release 2>/dev/null
echo "id=$ID"
echo "like=$ID_LIKE"
[ -d /mnt/wslg ] && echo "wslg=1"
command -v xfce4-session >/dev/null 2>&1 && echo "xfce=1"
command -v xrdp >/dev/null 2>&1 && echo "xrdp=1"
for f in /usr/share/applications/*.desktop; do
  [ -f "$f" ] || continue
  awk '/^\\[/{s=($0=="[Desktop Entry]")} s&&/^Name=/&&!n{n=substr($0,6)} s&&/^Exec=/&&!e{e=substr($0,6)} s&&/^NoDisplay=true/{h=1} s&&/^Terminal=true/{h=1} END{if(n&&e&&!h)print "app\\t" n "\\t" e}' "$f"
done
`

export async function guiStatus(name: string): Promise<{ ok: true; status: GuiStatus } | { ok: false; error: string }> {
  check(name)
  const [root, user] = await Promise.all([run(['-d', name, '-u', 'root', '--exec', 'sh', '-c', STATUS_SCRIPT]), run(['-d', name, '--', 'whoami'])])
  if (root.code !== 0 && !root.out.includes('id=')) return { ok: false, error: root.out.trim() || tr('Nie udało się sprawdzić dystrybucji.') }
  const kv = new Map<string, string>()
  const apps: { name: string; exec: string }[] = []
  for (const line of root.out.split(/\r?\n/)) {
    if (line.startsWith('app\t')) {
      const [, n, e] = line.split('\t')
      if (n && e && !apps.some((a) => a.name === n)) apps.push({ name: n, exec: e })
    } else {
      const i = line.indexOf('=')
      if (i > 0) kv.set(line.slice(0, i), line.slice(i + 1))
    }
  }
  const id = kv.get('id') ?? ''
  const like = kv.get('like') ?? ''
  const family = /debian|ubuntu/.test(`${id} ${like}`) ? 'debian' : /arch/.test(`${id} ${like}`) ? 'arch' : 'other'
  apps.sort((a, b) => a.name.localeCompare(b.name))
  return {
    ok: true,
    status: {
      family,
      osId: id,
      defaultUser: user.out.trim().split(/\r?\n/)[0] || null,
      wslg: kv.get('wslg') === '1',
      desktop: kv.get('xfce') === '1' && kv.get('xrdp') === '1',
      desktopSupported: family === 'debian',
      apps
    }
  }
}

// ---------- Dlugie zadania z podgladem na zywo ----------

export let jobSeq = 0
export function nextJobId() {
  return ++jobSeq
}

/** Uruchamia polecenie i wysyla jego wyjscie do okna (zdarzenia job:output i job:done). Z meta zadanie jest w centrum zadan i da sie je anulowac. */
export function startJob(sender: WebContents, file: string, args: string[], meta?: Omit<TaskMeta, 'cancel'>): number {
  const id = nextJobId()
  const tag = `job-${id}`
  const distro = args[args.indexOf('-d') + 1]
  const linux = args.includes('-d') && args.includes('--exec')
  const real = meta && linux ? wrapLinux(args, tag) : args
  const child = spawn(file, real, { windowsHide: true, env: ENV })
  const emit = meta
    ? taskSender(sender, id, {
        ...meta,
        cancel: async () => {
          child.kill()
          if (linux) await killLinux(distro, tag)
        }
      })
    : (ch: string, ...a: unknown[]) => !sender.isDestroyed() && sender.send(ch, id, ...a)
  const send = (chunk: string) => emit('job:output', chunk.replace(/\0/g, ''))
  child.stdout.on('data', (d) => send(String(d)))
  child.stderr.on('data', (d) => send(String(d)))
  let ended = false
  child.on('error', (err) => {
    send(`\n${err.message}\n`)
    if (!ended) emit('job:done', { ok: false, error: err.message })
    ended = true
  })
  child.on('close', (code) => {
    log('job', id, file, args.slice(0, 4), 'exit', code)
    if (ended) return
    ended = true
    emit('job:done', code === 0 ? { ok: true } : { ok: false, error: isCancelled(id) ? tr('Anulowano.') : tr('Polecenie zakończyło się kodem {0}', code) })
  })
  return id
}

const DEBIAN_DESKTOP = (user: string) => `
set -e
export DEBIAN_FRONTEND=noninteractive
echo ">>> Aktualizacja listy pakietów"
apt-get update
echo ">>> Instalacja pulpitu XFCE i serwera RDP (to potrwa kilka minut)"
apt-get install -y xfce4 xfce4-goodies xrdp dbus-x11
echo ">>> Konfiguracja xrdp na porcie ${RDP_PORT}"
sed -i 's/^port=3389$/port=${RDP_PORT}/' /etc/xrdp/xrdp.ini
adduser xrdp ssl-cert >/dev/null 2>&1 || true
if [ -n "${user}" ] && [ "${user}" != "root" ] && [ -d "/home/${user}" ]; then
  echo "xfce4-session" > "/home/${user}/.xsession"
  chown "${user}:" "/home/${user}/.xsession"
fi
echo ">>> Gotowe"
`

const APPS = {
  debian: 'set -e; export DEBIAN_FRONTEND=noninteractive; apt-get update; apt-get install -y x11-apps mousepad thunar xfce4-terminal; echo ">>> Gotowe"',
  arch: 'set -e; pacman -Sy --noconfirm --needed xorg-xeyes mousepad thunar xfce4-terminal; echo ">>> Gotowe"'
} as const

export function installDesktop(sender: WebContents, name: string, user: string | null): number {
  check(name)
  if (user && !/^[a-z_][a-z0-9_-]*$/.test(user)) throw new Error(tr('Nieprawidłowa nazwa użytkownika.'))
  return startJob(sender, 'wsl.exe', ['-d', name, '-u', 'root', '--exec', 'sh', '-c', DEBIAN_DESKTOP(user ?? '')], { kind: 'desktop', title: tr('Instalacja pulpitu XFCE'), distro: name })
}

export function installApps(sender: WebContents, name: string, family: 'debian' | 'arch'): number {
  check(name)
  return startJob(sender, 'wsl.exe', ['-d', name, '-u', 'root', '--exec', 'sh', '-c', APPS[family]], { kind: 'desktop', title: tr('Instalacja aplikacji'), distro: name })
}

export function updateWsl(sender: WebContents): number {
  return startJob(sender, 'wsl.exe', ['--update'], { kind: 'wsl-update', title: tr('Aktualizacja WSL') })
}

// ---------- Uruchamianie ----------

/** WSL wylacza dystrybucje, gdy nic w niej nie dziala z Windows. Ten proces trzyma ja przy zyciu, dopoki dziala pulpit. */
const keepAlive = new Map<string, ChildProcess>()

export async function launchDesktop(name: string): Promise<OpResult> {
  check(name)
  if (!keepAlive.has(name)) {
    const child = spawn('wsl.exe', ['-d', name, '--exec', 'sleep', 'infinity'], { windowsHide: true, env: ENV })
    child.on('exit', () => keepAlive.delete(name))
    keepAlive.set(name, child)
  }
  const start = await run(['-d', name, '-u', 'root', '--exec', 'sh', '-c', '(command -v systemctl >/dev/null && systemctl is-system-running >/dev/null 2>&1 && systemctl start xrdp) || service xrdp start'])
  if (start.code !== 0) return { ok: false, error: start.out.trim() || tr('Nie udało się uruchomić serwera xrdp.') }
  await new Promise((r) => setTimeout(r, 1500))
  spawn('mstsc.exe', [`/v:localhost:${RDP_PORT}`], { detached: true, stdio: 'ignore' }).unref()
  return { ok: true }
}

export async function stopDesktop(name: string): Promise<OpResult> {
  check(name)
  await run(['-d', name, '-u', 'root', '--exec', 'sh', '-c', '(command -v systemctl >/dev/null && systemctl stop xrdp xrdp-sesman) || service xrdp stop'])
  keepAlive.get(name)?.kill()
  keepAlive.delete(name)
  return { ok: true }
}

/** Uruchamia aplikacje GUI przez WSLg. Usuwamy kody pol z Exec (%U, %f itd.). */
export function launchApp(name: string, exec: string): OpResult {
  check(name)
  const cmd = exec.replace(/%[a-zA-Z%]/g, '').trim()
  if (!cmd) return { ok: false, error: tr('Pusta komenda.') }
  spawn('wsl.exe', ['-d', name, '--exec', 'sh', '-c', cmd], { detached: true, stdio: 'ignore', windowsHide: true, env: ENV }).unref()
  return { ok: true }
}

export function stopAll() {
  for (const c of keepAlive.values()) c.kill()
  keepAlive.clear()
}
