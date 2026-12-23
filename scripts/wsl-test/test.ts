import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import * as iso from '../../src/main/isoinstall'
import * as desk from '../../src/main/desktop'
import * as wsl from '../../src/main/wsl'
import { wslReadiness } from '../../src/main/wslsetup'
import { compareVersions } from '../../src/main/updater'
import { setLang } from '../../src/main/i18n'

setLang('pl')
const ISO = ['D:\\test.iso', join(process.cwd(), 'test.iso')].find((p) => existsSync(p))!
const ROOT = 'D:\\WSL'
let failed = 0
let usedFallback = false
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name} ${extra}`)
  if (!ok) failed++
}
export const sh = (distro: string, script: string, user?: string) => {
  try {
    return execFileSync('wsl.exe', ['-d', distro, ...(user ? ['-u', user] : []), '--exec', 'sh', '-c', script], { env: { ...process.env, WSL_UTF8: '1' }, encoding: 'utf8' }).replace(/\0/g, '').trim()
  } catch (e) {
    return 'EXC ' + String((e as { stdout?: string }).stdout ?? e)
  }
}

type Res = { ok: boolean; error?: string; timings?: number[] }
/** Zadanie z procesu glownego jako obietnica; dziennik na ekran. */
export function job(start: (sender: never) => number, onProgress?: (n: number) => void) {
  return new Promise<Res>((resolve) => {
    const sender = {
      isDestroyed: () => false,
      send: (ch: string, _id: number, ...a: unknown[]) => {
        if (ch === 'job:output') {
          if (String(a[0]).includes('używam wolniejszej metody')) usedFallback = true
          process.stdout.write(String(a[0]))
        }
        if (ch === 'job:progress') onProgress?.(a[0] as number)
        if (ch === 'job:done') resolve(a[0] as Res)
      }
    }
    start(sender as never)
  })
}

async function install(name: string) {
  let ticks = 0
  const r = await job((s) => iso.install(s, { iso: ISO, name, folder: join(ROOT, name), user: 'tester', password: 'Test123!', hostname: 'testbox', systemd: true, makeDefault: false }), () => ticks++)
  check(`instalacja ${name}`, r.ok, `${r.error ?? ''} kroki(ms): ${r.timings?.map(Math.round).join(', ')} postęp: ${ticks}`)
  return r
}
const list = (d: string) => sh(d, "cd / && find . -xdev \\( -path ./proc -o -path ./sys -o -path ./dev -o -path ./run -o -path ./tmp -o -path ./mnt -o -path ./var/log -o -path ./var/lib/systemd -o -path ./var/cache \\) -prune -o -printf '%y %m %U:%G %p\\n' | LC_ALL=C sort | grep -v lost+found > /tmp/list; wc -l < /tmp/list; md5sum < /tmp/list; getcap -r /usr/bin /usr/lib 2>/dev/null | wc -l", 'root')

const MODE = process.argv[3] ?? 'speed'
check('wersje', compareVersions('v1.0.0-beta.10', '1.0.0-beta.9') === 1 && compareVersions('1.0.0', '1.0.0-beta.9') === 1 && compareVersions('1.0.0-beta.7', '1.0.0-beta.7') === 0)
const rd = await wslReadiness()
check('gotowość WSL', rd.state === 'ready', JSON.stringify(rd))
const fast = await install('fast')
check('szybka metoda bez zapasowej', !usedFallback)
check('użytkownik', sh('fast', 'id -un') === 'tester', sh('fast', 'id'))
check('system', /Debian/.test(sh('fast', '. /etc/os-release; echo "$PRETTY_NAME"')))
check('hasło działa z sudo', sh('fast', 'echo "Test123!" | sudo -S id -u 2>/dev/null') === '0')
check('sprzątanie', sh('fast', 'ls -A / | grep -c omnitux || true', 'root') === '0', sh('fast', 'ls -A /', 'root').replace(/\n/g, ' '))
check('systemd', /systemd/.test(sh('fast', 'cat /proc/1/comm', 'root')), sh('fast', 'systemctl is-system-running', 'root'))
check('dpkg --verify', !sh('fast', "dpkg --verify 2>/dev/null | grep -c '^missing' || true", 'root').startsWith('EXC'), sh('fast', "dpkg --verify 2>/dev/null | grep '^missing' | head -n 5", 'root'))

check('apt-get check', sh('fast', 'apt-get check >/dev/null 2>&1; echo $?', 'root') === '0', sh('fast', 'apt-get check 2>&1 | tail -n 4', 'root'))
if (MODE === 'move') {
  const w = (...a: string[]) => { try { return execFileSync('wsl.exe', a, { env: { ...process.env, WSL_UTF8: '1' }, encoding: 'utf8', stdio: 'pipe' }).trim() || 'ok' } catch (e) { return 'EXC ' + String((e as { stdout?: string }).stdout ?? e).trim().slice(0, 160) } }
  const info = () => console.log('  helper: ' + sh('omnitux-helper', "cat /proc/partitions | awk '$4 ~ /^sd/ {printf \"%s:%s \", $4, $3}'; echo; grep -E 'omnitux|ext4' /proc/self/mountinfo", 'root') + '\n  ' + w('-l', '-v'))
  let n = 0
  const mv1 = (label: string, d: string) => { n++; const to = (n % 2 ? 'C' : 'D') + ':\\mv-' + d + n; mkdirSync(to, { recursive: true }); console.log('MOVE ' + label + ' ' + d + ' -> ' + to + ': ' + w('--manage', d, '--move', to)) }
  info()
  w('--terminate', 'fast'); info()
  mv1('po terminate', 'fast')
  w('--export', 'omnitux-helper', 'D:\\h.tar'); w('--import', 'ctl', 'D:\\ctl', 'D:\\h.tar')
  mv1('kontrolna, nigdy nie startowala', 'ctl')
  sh('ctl', 'true'); w('--terminate', 'ctl'); mv1('kontrolna po terminate', 'ctl')
  w('--terminate', 'omnitux-helper'); mv1('po zatrzymaniu pomocnika', 'fast')
  await new Promise((r) => setTimeout(r, 15000)); mv1('po 15 s', 'fast')
  w('--shutdown'); mv1('po shutdown', 'fast'); mv1('po shutdown', 'ctl')
  await new Promise((r) => setTimeout(r, 10000)); mv1('po shutdown + 10 s', 'fast')
  finish()
}
if (MODE === 'desktop') {
  await desktops()
  finish()
}
process.env.OMNITUX_NO_FAST = '1'
const slow = await install('slow')
delete process.env.OMNITUX_NO_FAST
console.log('szybka:\n' + list('fast') + '\nstara:\n' + list('slow'))
sh('slow', 'cp /tmp/list /mnt/d/slow.txt; true', 'root'); sh('fast', 'cp /tmp/list /mnt/d/fast.txt; true', 'root')
console.log('różnice:\n' + sh('fast', 'diff /mnt/d/slow.txt /mnt/d/fast.txt | head -n 30', 'root'))
console.log(`CZAS rozpakowania: stara ${slow.timings?.[1]} ms, szybka ${fast.timings?.[1]} ms`)

const mv = await wsl.moveDistro('fast', join('C:\\WSL-test', 'fast'))
check('przeniesienie', mv.ok && existsSync('C:\\WSL-test\\fast\\ext4.vhdx') && sh('fast', 'id -un') === 'tester', JSON.stringify(mv))
finish()

function finish(): never {
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
}

/** Instalacja i start pulpitow w trybie Okno (VNC), WSLg i Wayland. */
async function desktops() {
  for (const [de, tool] of [['xfce', 'vnc'], [null, 'wslg'], ['sway', 'wayland']] as const) {
    const r = await job((s) => desk.installDesktopParts(s, 'fast', 'debian', de, tool))
    check(`instalacja pulpitu ${de ?? ''} ${tool}`, r.ok, r.error ?? '')
  }
  const st = await desk.desktopStatus('fast')
  check('wykrywanie pulpitów', st.ok && st.status.desktops.includes('xfce') && st.status.desktops.includes('sway'), JSON.stringify(st))
  for (const [mode, de] of [['window', 'xfce'], ['wslg', 'xfce'], ['wslg', 'sway']] as const) {
    const t0 = Date.now()
    const r = await desk.startDesktop('fast', mode, de, 1280, 800)
    check(`start ${de} (${mode})`, r.ok, `${Date.now() - t0} ms ${r.ok ? '' : r.error}`)
    await new Promise((x) => setTimeout(x, 3000))
    console.log(sh('fast', 'ps -eo comm= | grep -E "xfce4-panel|xfwm4|xfdesktop|sway|Xwayland|Xtigervnc" | sort | uniq -c'))
    if (!r.ok) console.log((await desk.desktopLog('fast')).text)
    await desk.stopDesktop('fast')
    await new Promise((x) => setTimeout(x, 2000))
    check(`stop ${de} (${mode})`, !sh('fast', 'pgrep -x "xfwm4|sway|Xtigervnc" || true'))
  }
}
