// Plasma (Wayland) w WSLg na Ubuntu 26.04: start przez prawdziwy kod aplikacji, zrzut okna, zatrzymanie.
import { execFileSync } from 'node:child_process'
import * as desk from '../../src/main/desktop'
import { setLang } from '../../src/main/i18n'

setLang('pl')
const D = 'Ubuntu-26.04'
let failed = 0
const check = (name: string, ok: boolean, extra = '') => {
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name} ${extra}`)
  if (!ok) failed++
}
const sh = (script: string, user = 'tester') => {
  try {
    return execFileSync('wsl.exe', ['-d', D, '-u', user, '--exec', 'sh', '-c', script], { env: { ...process.env, WSL_UTF8: '1' }, encoding: 'utf8' }).replace(/\0/g, '').trim()
  } catch (e) {
    return 'EXC ' + String((e as { stdout?: string }).stdout ?? e)
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const t0 = Date.now()
const r = await desk.startDesktop(D, 'wslg', 'kde-wayland', 900, 600)
check('start Plasmy', r.ok, `${Date.now() - t0} ms ${r.ok ? '' : r.error}`)
await wait(15000)
const kwin = sh('pgrep -x kwin_wayland')
check('KWin i plasmashell działają', /^\d+$/.test(kwin) && /^\d+/.test(sh('pgrep -x plasmashell')), kwin)
console.log(sh("ps -eo pid,args | grep -E 'kwin|plasma|Xwayland' | grep -v grep | cut -c1-180"))
const win = sh("DISPLAY=:0 xwininfo -root -tree | grep 900x600 | head -n 3")
check('okno 900x600', /900x600/.test(win), win)
sh("cd /tmp && id=$(DISPLAY=:0 xwininfo -root -tree | grep 900x600 | awk '{print $1; exit}'); DISPLAY=:0 import -window $id /tmp/kde.png")
// Zrzut w dzienniku (base64): artefaktów nie da się pobrać wszędzie.
console.log('@@JPG\n' + sh('convert /tmp/kde.png -quality 80 jpg:- | base64 -w 200') + '\n@@END')
console.log((await desk.desktopLog(D)).text.split('\n').filter((l) => !/dbus-daemon|QThreadStorage/.test(l)).slice(-60).join('\n'))
sh("DISPLAY=:0 xdotool windowsize $(DISPLAY=:0 xwininfo -root -tree | grep 900x600 | awk '{print $1; exit}') 1000 650")
await wait(4000)
const big = sh("DISPLAY=:0 xwininfo -root -tree | grep -i compositor; XDG_RUNTIME_DIR=/run/user/$(id -u) WAYLAND_DISPLAY=wayland-1 kscreen-doctor -o 2>&1 | grep -i geometry")
check('zmiana rozmiaru okna zmienia rozdzielczość', /1000x650/.test(big) && /Geometry.*1000x650/i.test(big.replace(/\x1b\[[0-9;]*m/g, '')), big)
check('KWin nie padł', sh('pgrep -x kwin_wayland') === kwin)
await desk.stopDesktop(D)
await wait(4000)
check('stop', !sh('pgrep -x "kwin_wayland|plasmashell" || true'), sh('ps -eo args | grep -E "kwin|plasma" | grep -v grep'))
console.log(sh('tr -d "\\r" < scripts/wsl-test/sizes.sh > /tmp/sizes.sh; bash /tmp/sizes.sh 2>&1'))
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
