// Pulpity Wayland w WSLg na Ubuntu 26.04: start przez kod aplikacji, rozmiar okna, zrzut, zatrzymanie.
// Uzycie: run.mjs wayland.ts <id pulpitu> <proces kompozytora>
import { execFileSync } from 'node:child_process'
import * as desk from '../../src/main/desktop'
import { setLang } from '../../src/main/i18n'
import type { DesktopEnv } from '../../src/shared/types'

setLang('pl')
const D = 'Ubuntu-26.04'
const DE = process.argv[3] as DesktopEnv
const PROC = process.argv[4]
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name} ${extra}`)
  if (!ok) failed++
}
const sh = (script: string) => {
  try {
    return execFileSync('wsl.exe', ['-d', D, '-u', 'tester', '--exec', 'sh', '-c', script], { env: { ...process.env, WSL_UTF8: '1' }, encoding: 'utf8', timeout: 30000 }).replace(/\0/g, '').trim()
  } catch (e) {
    return 'EXC ' + String((e as { stdout?: string }).stdout ?? e)
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const windows = () => sh(`DISPLAY=:0 timeout 5 xwininfo -root -tree | grep '": ' | grep -v 'Weston WM' | cut -c1-140`)

const t0 = Date.now()
const r = await desk.startDesktop(D, 'wslg', DE, 900, 600)
check(`start ${DE}`, r.ok, `${Date.now() - t0} ms ${r.ok ? '' : r.error}`)
await wait(8000)
const pid = sh(`pgrep -x ${PROC} | head -n1`)
check('kompozytor działa', /^\d+$/.test(pid), pid)
if (DE === 'kde-wayland') check('plasmashell działa', /^\d+/.test(sh('pgrep -x plasmashell')))
const win = windows()
if (DE === 'gnome-wayland') {
  // Okno GNOME (mutter-devkit) jest klientem Wayland, nie widac go przez X11.
  console.log(sh('ps -eo args | grep -E "gnome-shell|mutter" | grep -v grep; tail -n 25 /mnt/wslg/weston.log'))
  check('okno mutter-devkit', /mutter-devkit/.test(sh('ps -eo args | grep devkit | grep -v grep | grep -v gnome-shell')))
} else {
  check('okno 900x600', /900x600/.test(win), win)
  const id = win.trim().split(/\s/)[0]
  const shot = sh(`DISPLAY=:0 timeout 10 import -window ${id} -quality 70 jpg:- | base64 -w 200`)
  console.log('@@JPG\n' + shot + '\n@@END')
  sh(`DISPLAY=:0 timeout 5 xdotool windowsize ${id} 1000 650`)
  await wait(3000)
  check('okno daje się rozciągnąć', /1000x650/.test(windows()), windows())
}
console.log((await desk.desktopLog(D)).text.split('\n').filter((l) => l.trim() && !/dbus-daemon|QThreadStorage|libEGL|MESA/.test(l)).slice(-40).join('\n'))
check('kompozytor nie padł', !!pid && sh(`pgrep -x ${PROC} | head -n1`) === pid)
await desk.stopDesktop(D)
await wait(4000)
check('stop', !sh(`pgrep -x ${PROC} || true`))
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
