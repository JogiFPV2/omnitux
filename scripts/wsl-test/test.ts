import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as iso from '../../src/main/isoinstall'
import { setLang } from '../../src/main/i18n'

setLang('pl')
const ISO = ['D:\\test.iso', join(process.cwd(), 'test.iso')].find((p) => existsSync(p))!
const ROOT = 'D:\\WSL'
let failed = 0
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
        if (ch === 'job:output') process.stdout.write(String(a[0]))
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

const fast = await install('fast')
check('użytkownik', sh('fast', 'id -un') === 'tester', sh('fast', 'id'))
check('system', /Debian/.test(sh('fast', '. /etc/os-release; echo "$PRETTY_NAME"')))
check('hasło działa z sudo', sh('fast', 'echo "Test123!" | sudo -S id -u 2>/dev/null') === '0')
check('sprzątanie', sh('fast', 'ls -A / | grep -c omnitux || true', 'root') === '0', sh('fast', 'ls -A /', 'root').replace(/\n/g, ' '))
check('systemd', /systemd/.test(sh('fast', 'cat /proc/1/comm', 'root')), sh('fast', 'systemctl is-system-running', 'root'))
check('dpkg --verify', !sh('fast', "dpkg --verify 2>/dev/null | grep -c '^missing' || true", 'root').startsWith('EXC'), sh('fast', "dpkg --verify 2>/dev/null | grep '^missing' | head -n 5", 'root'))

process.env.OMNITUX_NO_FAST = '1'
const slow = await install('slow')
delete process.env.OMNITUX_NO_FAST
console.log('szybka:\n' + list('fast') + '\nstara:\n' + list('slow'))
sh('slow', 'cp /tmp/list /mnt/d/slow.txt; true', 'root'); sh('fast', 'cp /tmp/list /mnt/d/fast.txt; true', 'root')
console.log('różnice:\n' + sh('fast', 'diff /mnt/d/slow.txt /mnt/d/fast.txt | head -n 30', 'root'))
console.log(`CZAS rozpakowania: stara ${slow.timings?.[1]} ms, szybka ${fast.timings?.[1]} ms`)

console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
