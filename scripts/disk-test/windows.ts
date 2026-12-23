// Test na prawdziwym Windows (GitHub Actions): podzial dzialajacego C: i pelny obieg na dyskach wirtualnych.
// UWAGA: zmienia partycje komputera, na ktorym dziala. Uruchamiac tylko na maszynie do wyrzucenia.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { openSync, closeSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dataLoss, fingerprint, fsChoices, GiB, MiB, splitOps, usable, type PartOp } from '../../src/shared/partplan'
import type { DiskLayout, DiskPartition } from '../../src/shared/types'
import { setLang } from '../../src/main/i18n'
import * as parts from '../../src/main/partitions'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Tylko w GitHub Actions.')
setLang('pl')
let failed = 0
const check = (name: string, ok: boolean, extra: unknown = '') => {
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}`, typeof extra === 'string' ? extra : JSON.stringify(extra))
  if (!ok) failed++
}
const psh = (s: string) => execFileSync('powershell.exe', ['-NoProfile', '-Command', s], { encoding: 'utf8' }).trim()
const layouts = async () => {
  const r = await parts.listPartitions()
  if (!r.ok) throw new Error(r.error)
  return r.layouts
}
const show = (l: DiskLayout) => l.partitions.map((p) => `${p.kind}${p.driveLetter ? ' ' + p.driveLetter : ''} ${p.fileSystem ?? '-'} "${p.label ?? ''}" @${p.offsetBytes}+${(p.sizeBytes / GiB).toFixed(3)}G`).join(' | ')
type Res = { ok: boolean; error?: string }
async function apply(name: string, l: DiskLayout, ops: PartOp[], o: { confirm?: string; base?: string; fail?: RegExp } = {}) {
  const t0 = Date.now()
  const r = await new Promise<Res>((resolve) => {
    const sender = { isDestroyed: () => false, send: (ch: string, _id: number, ...a: unknown[]) => { if (ch === 'job:output') process.stdout.write(`   | [${Math.round((Date.now() - t0) / 1000)}s] ${a[0]}`); if (ch === 'job:done') resolve(a[0] as Res) } }
    parts.applyPlan(sender as never, { disk: l.disk.number, base: o.base ?? fingerprint(l), ops, confirm: o.confirm ?? (dataLoss(l, ops).length ? String(l.disk.number) : '') })
  })
  await new Promise((x) => setTimeout(x, 50))
  const ok = o.fail ? !r.ok && o.fail.test(r.error ?? '') : r.ok
  check(name, ok, `${Date.now() - t0} ms ${r.error ?? ''}`)
  const now = (await layouts()).find((x) => x.disk.number === l.disk.number)!
  console.log('     ' + show(now))
  if (o.fail) check(`${name}: dysk bez zmian`, fingerprint(now) === fingerprint(l))
  return now
}
const at = (l: DiskLayout, offset: number) => l.partitions.find((p) => p.offsetBytes === offset && p.kind !== 'free')!
const gap = (l: DiskLayout) => l.partitions.filter((p) => p.kind === 'free').sort((a, b) => b.sizeBytes - a.sizeBytes)[0]
const files = new Map<string, string>()
function fill(dir: string, mb = 40) {
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < 4; i++) {
    const b = randomBytes((mb / 4) * MiB)
    writeFileSync(`${dir}\\plik${i}.bin`, b)
    files.set(`${dir}\\plik${i}.bin`, createHash('sha256').update(b).digest('hex'))
  }
}
const intact = (prefix: string, as = prefix) => [...files].filter(([f]) => f.startsWith(prefix)).every(([f, h]) => { const x = as + f.slice(prefix.length); return existsSync(x) && createHash('sha256').update(readFileSync(x)).digest('hex') === h })

const MODE = process.argv[3]
if (MODE === 'c') {
// ---------- 1. Dzialajacy Windows ----------
const boot0 = psh('(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.Ticks')
let all = await layouts()
for (const l of all) console.log(`dysk ${l.disk.number} ${l.disk.name} ${l.disk.partitionStyle} ${l.disk.uniqueId} win=${l.disk.isBoot}/${l.disk.isSystem}\n     ${show(l)}`)
let win = all.find((l) => l.disk.isBoot)!
let c = win.partitions.find((p) => p.isBoot)!
check('C: rozpoznane', c?.driveLetter === 'C' && c.fileSystem === 'NTFS')
const lim = await parts.supportedSize(win.disk.number, c.offsetBytes)
check('możliwe rozmiary C:', lim.ok, lim)
fill('C:\\omx-test')
await apply('usunięcie C: odrzucone', win, [{ type: 'delete', offset: c.offsetBytes }], { fail: /Windows/ })
await apply('czyszczenie dysku z Windowsem odrzucone', win, [{ type: 'clear' }], { fail: /Windows/ })
if (lim.ok) {
  const keep = Math.max(c.sizeBytes / 2, lim.min + 2 * GiB)
  console.log(`zajęte na C: ${((c.sizeBytes - c.freeBytes!) / GiB).toFixed(1)} GB`)
  check('miejsce na podział', keep < c.sizeBytes - GiB, `min ${(lim.min / GiB).toFixed(1)} GB z ${(c.sizeBytes / GiB).toFixed(1)} GB`)
  win = await apply('PODZIAŁ C:', win, splitOps(c, keep, { fs: 'ntfs', label: 'Dane', letter: 'T' }))
  c = win.partitions.find((p) => p.isBoot)!
  check('pliki na C: całe', intact('C:\\omx-test'))
  fill('T:\\dane')
  const t = win.partitions.find((p) => p.driveLetter === 'T')!
  await apply('bez potwierdzenia odrzucone', win, [{ type: 'delete', offset: t.offsetBytes }], { confirm: '', fail: /Potwierdź/ })
  win = await apply('usunięcie nowej partycji', win, [{ type: 'delete', offset: t.offsetBytes }])
  const lost = win.lost?.find((x) => x.offset === t.offsetBytes)
  check('do przywrócenia', !!lost, win.lost)
  if (lost) {
    win = await apply('przywrócenie na dysku Windows', win, [{ type: 'restore', part: lost }])
    const b = at(win, t.offsetBytes)
    check('pliki po przywróceniu całe', !!b?.driveLetter && intact('T:', `${b.driveLetter}:`), b)
    win = await apply('usunięcie i powiększenie C: z powrotem', win, [{ type: 'delete', offset: t.offsetBytes }, { type: 'resize', offset: c.offsetBytes, size: t.offsetBytes + t.sizeBytes - c.offsetBytes }])
    check('pliki na C: całe po powrocie', intact('C:\\omx-test'))
  }
  check('bez restartu', psh('(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.Ticks') === boot0)
}

} else {
// ---------- 2. Dyski wirtualne ----------
const vhd = (name: string, mb: number) => {
  const f = `C:\\${name}.vhdx`
  writeFileSync('C:\\dp.txt', `create vdisk file="${f}" maximum=${mb} type=expandable\r\nselect vdisk file="${f}"\r\nattach vdisk\r\n`)
  execFileSync('diskpart.exe', ['/s', 'C:\\dp.txt'])
  return Number(psh(`(Get-Disk | Where-Object Location -eq '${f}').Number`))
}
const n = vhd('omx1', 12000)
const get = async () => (await layouts()).find((l) => l.disk.number === n)!
let d = await get()
console.log(`dysk ${n} ${d.disk.partitionStyle} ${d.disk.uniqueId}`)
d = await apply('przygotowanie i 3 partycje w jednym planie', d, [
  { type: 'clear' },
  { type: 'create', offset: MiB, size: 4 * GiB, fs: 'ntfs', label: "Pierwsza", letter: 'M' },
  { type: 'create', offset: MiB + 4 * GiB, size: 2 * GiB, fs: 'exfat', label: 'Druga', letter: 'N' },
  { type: 'create', offset: MiB + 6 * GiB, size: GiB, fs: 'fat32', label: 'TRZY', letter: null }
])
fill('M:\\a'); fill('N:\\b')
const old = fingerprint(d)
const m = d.partitions.find((p) => p.driveLetter === 'M')!
const nn = d.partitions.find((p) => p.driveLetter === 'N')!
d = await apply('etykieta i litera', d, [{ type: 'label', offset: m.offsetBytes, label: 'Zażółć 1' }, { type: 'letter', offset: nn.offsetBytes, letter: 'P' }])
check('etykieta', at(d, m.offsetBytes).label === 'Zażółć 1' && at(d, nn.offsetBytes).driveLetter === 'P')
check('pliki pod nową literą', intact('N:', 'P:'))
await apply('stary plan odrzucony', d, [{ type: 'delete', offset: m.offsetBytes }], { base: old, fail: /zmienił się/ })
const h = openSync('M:\\a\\plik0.bin', 'r')
await apply('otwarty plik: usunięcie odrzucone', d, [{ type: 'delete', offset: m.offsetBytes }], { fail: /otwarte pliki/ })
await apply('otwarty plik: formatowanie odrzucone', d, [{ type: 'resize', offset: m.offsetBytes, size: 3 * GiB }, { type: 'format', offset: m.offsetBytes, fs: 'ntfs', label: '' }], { fail: /otwarte pliki/ })
closeSync(h)
d = await apply('zmniejszenie NTFS', d, [{ type: 'resize', offset: m.offsetBytes, size: 2 * GiB }])
check('pliki po zmniejszeniu', intact('M:'))
d = await apply('powiększenie NTFS', d, [{ type: 'resize', offset: m.offsetBytes, size: 3 * GiB }])
check('pliki po powiększeniu', intact('M:'))
d = await apply('usunięcie exFAT', d, [{ type: 'delete', offset: nn.offsetBytes }])
const lost = d.lost?.find((x) => x.offset === nn.offsetBytes)
check('exFAT do przywrócenia', !!lost)
if (lost) {
  d = await apply('przywrócenie exFAT', d, [{ type: 'restore', part: lost }])
  const b = at(d, nn.offsetBytes)
  check('pliki exFAT całe', !!b?.driveLetter && intact('N:', `${b.driveLetter}:`))
}

// ---------- 3. ext4 przez WSL ----------
const u = usable(d, gap(d))
check('ext4 dostępny', fsChoices(d, u.size).includes('ext4'))
d = await apply('nowa ext4', d, [{ type: 'create', offset: u.offset, size: 4 * GiB, fs: 'ext4', label: 'linux', letter: null }])
let e = at(d, u.offset)
check('ext4 rozpoznana', e?.fileSystem === 'ext4' && e.label === 'linux' && !!e.freeBytes, e)
const wsl = (s: string) => execFileSync('wsl.exe', ['-d', 'omnitux-helper', '-u', 'root', '--exec', 'sh', '-c', s], { encoding: 'utf8', timeout: 120000 }).replace(/\0/g, '').trim()
const inExt = (s: string) => {
  execFileSync('wsl.exe', ['--mount', `\\\\.\\PHYSICALDRIVE${n}`, '--bare'], { timeout: 120000 })
  try {
    return wsl(`sleep 2; d=$(blkid -t PARTUUID=${e.guid!.replace(/[{}]/g, '')} -o device); mkdir -p /mnt/t; mount $d /mnt/t && { ${s}; }; umount /mnt/t`)
  } finally {
    execFileSync('wsl.exe', ['--unmount', `\\\\.\\PHYSICALDRIVE${n}`], { timeout: 120000 })
  }
}
inExt('dd if=/dev/urandom of=/mnt/t/a bs=1M count=300 2>/dev/null; cd /mnt/t; sha256sum a > sum; cd /')
await new Promise((x) => setTimeout(x, 4000))
d = await get()
const el = await parts.supportedSize(n, u.offset)
check('możliwe rozmiary ext4', el.ok && el.min > 300 * MiB && el.max > 4 * GiB, el)
d = await get()
d = await apply('zmniejszenie ext4', d, [{ type: 'resize', offset: u.offset, size: 2 * GiB }])
check('ext4 cała po zmniejszeniu', /OK/.test(inExt('cd /mnt/t; sha256sum -c sum; cd /')))
await new Promise((x) => setTimeout(x, 4000))
d = await get()
d = await apply('powiększenie ext4', d, [{ type: 'resize', offset: u.offset, size: 3 * GiB }])
check('ext4 cała po powiększeniu', /OK/.test(inExt('cd /mnt/t; sha256sum -c sum; df -k /mnt/t >&2; cd /')))
await new Promise((x) => setTimeout(x, 4000))
d = await get()
check('sąsiednie partycje całe po WSL', intact('M:'), show(d))
d = await apply('formatowanie ext4 na NTFS', d, [{ type: 'format', offset: u.offset, fs: 'ntfs', label: 'x' }])
check('NTFS z literą', at(d, u.offset).fileSystem === 'NTFS' && !!at(d, u.offset).driveLetter)

// ---------- 4. MBR ----------
const n2 = vhd('omx2', 3000)
psh(`Initialize-Disk -Number ${n2} -PartitionStyle MBR`)
let b = (await layouts()).find((l) => l.disk.number === n2)!
const g = usable(b, gap(b))
b = await apply('MBR: dwie partycje', b, [{ type: 'create', offset: g.offset, size: GiB, fs: 'ntfs', label: 'mbr', letter: 'Q' }, { type: 'create', offset: g.offset + GiB, size: GiB / 2, fs: 'fat32', label: 'F', letter: null }])
fill('Q:\\m')
b = await apply('MBR: zmniejszenie', b, [{ type: 'resize', offset: g.offset, size: GiB / 2 }])
b = await apply('MBR: usunięcie', b, [{ type: 'delete', offset: g.offset }])
const ml = b.lost?.find((x) => x.offset === g.offset)
if (ml) b = await apply('MBR: przywrócenie', b, [{ type: 'restore', part: ml }])
const mb = at(b, g.offset) as DiskPartition | undefined
check('MBR: pliki całe', !!mb?.driveLetter && intact('Q:', `${mb.driveLetter}:`))
}

console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
