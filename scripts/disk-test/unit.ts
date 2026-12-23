// Testy planu partycji (bez Windows): node scripts/wsl-test/run.mjs ../disk-test/unit.ts
import { applyOp, dataLoss, fingerprint, fsChoices, GiB, growLimit, lostPartitions, MiB, simulate, splitOps, usable, verifyAfter, type PartOp } from '../../src/shared/partplan'
import { buildLayout, type RawPartition } from '../../src/main/system'
import type { PhysicalDisk } from '../../src/shared/types'

let failed = 0
const check = (name: string, ok: boolean, extra: unknown = '') => {
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}`, ok ? '' : extra)
  if (!ok) failed++
}
const throws = (name: string, f: () => unknown, re?: RegExp) => {
  try {
    f()
    check(name, false, 'brak błędu')
  } catch (e) {
    check(name, !re || re.test(String(e)), String(e))
  }
}
const disk = (x: Partial<PhysicalDisk> = {}): PhysicalDisk => ({ number: 0, name: 'D', sizeBytes: 500 * GiB, partitionStyle: 'GPT', busType: 'NVMe', isSystem: true, isBoot: true, isOffline: false, uniqueId: 'U1', healthy: true, ...x })
const EFI = '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}', BASIC = '{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}', REC = '{de94bba4-06d1-4d40-a16a-bfd50179d6ac}'
const cSize = 400 * GiB
const raw: RawPartition[] = [
  { Disk: 0, Number: 1, Offset: MiB, Size: 100 * MiB, GptType: EFI, IsSystem: true, Fs: 'FAT32', Free: 70 * MiB, Guid: '{1}' },
  { Disk: 0, Number: 3, Offset: 200 * MiB, Size: cSize, GptType: BASIC, Letter: 'C', IsBoot: true, Fs: 'NTFS', Free: 300 * GiB, Guid: '{3}' },
  { Disk: 0, Number: 4, Offset: 200 * MiB + cSize, Size: 700 * MiB, GptType: REC, Fs: 'NTFS', Free: 100 * MiB, Guid: '{4}' }
]
const win = buildLayout(disk(), raw, ['C'])
const c = win.partitions.find((p) => p.driveLetter === 'C')!
const half = splitOps(c, cSize / 2, { fs: 'ntfs', label: 'Dane', letter: '' })
const after = simulate(win, half)
check('podział C: na pół', after.partitions.filter((p) => p.kind === 'basic').map((p) => p.sizeBytes / GiB).join() === '200,200', after.partitions)
check('odzyskiwanie nietknięte', after.partitions.some((p) => p.guid === '{4}' && p.offsetBytes === 200 * MiB + cSize && p.sizeBytes === 700 * MiB))
check('podział nie usuwa danych', dataLoss(win, half).length === 0)
check('wejście bez zmian', c.sizeBytes === cSize)
check('C: nie urośnie przez odzyskiwanie', growLimit(win, c) === cSize)
throws('C: mniejsze niż dane', () => applyOp(win, { type: 'resize', offset: c.offsetBytes, size: 50 * GiB }), /Za mało miejsca/)
for (const t of ['delete', 'format', 'letter'] as const) throws(`C: ${t}`, () => applyOp(win, { type: t, offset: c.offsetBytes, fs: 'ntfs', label: '', letter: 'X' } as PartOp), /działającym Windowsem/)
for (const o of [MiB, 200 * MiB + cSize]) throws(`EFI/odzyskiwanie ${o}`, () => applyOp(win, { type: 'delete', offset: o }))
throws('czyszczenie dysku z Windowsem', () => applyOp(win, { type: 'clear' }), /zawiera Windows/)
check('bez Linuxa na dysku z Windowsem', !fsChoices(win, GiB).includes('ext4'))
const gap = win.partitions.at(-1)!
throws('nakładanie partycji', () => applyOp(win, { type: 'create', offset: 100 * GiB, size: GiB, fs: 'ntfs', label: '', letter: null }), /nie jest wolne/)
throws('poza końcem dysku', () => applyOp(win, { type: 'create', offset: usable(win, gap).offset, size: usable(win, gap).size + MiB, fs: 'ntfs', label: '', letter: null }), /nie jest wolne/)
check('całe wolne miejsce', !!applyOp(win, { type: 'create', offset: usable(win, gap).offset, size: usable(win, gap).size, fs: 'ntfs', label: '', letter: null }))
throws('zła etykieta', () => applyOp(win, { type: 'label', offset: c.offsetBytes, label: "x'; rm" }))
for (const [n, x] of [['offline', { isOffline: true }], ['tylko do odczytu', { isReadOnly: true }], ['uszkodzony', { healthy: false }], ['dynamiczny', { managed: true }]] as const)
  throws(`dysk ${n}`, () => applyOp(buildLayout(disk(x), raw), half[0]))
throws('BitLocker zablokowany', () => applyOp(buildLayout(disk(), raw.map((r) => (r.Letter ? { ...r, Bl: 2 } : r))), half[0]), /BitLocker/)
check('BitLocker odblokowany', !!applyOp(buildLayout(disk(), raw.map((r) => (r.Letter ? { ...r, Bl: 1, Conv: 1 } : r))), half[0]))
throws('BitLocker w trakcie', () => applyOp(buildLayout(disk(), raw.map((r) => (r.Letter ? { ...r, Bl: 0, Conv: 2 } : r))), half[0]), /BitLocker/)

// Kontrola po operacji
const real = applyOp(win, half[0])
check('kontrola: zgodny', verifyAfter(win, half[0], real) === null)
check('kontrola: inna partycja zmieniona', verifyAfter(win, half[0], { ...real, partitions: real.partitions.map((p) => (p.guid === '{4}' ? { ...p, sizeBytes: 600 * MiB } : p)) }) !== null)
check('kontrola: zniknęła partycja', verifyAfter(win, half[0], { ...real, partitions: real.partitions.filter((p) => p.guid !== '{1}') }) !== null)
check('odcisk zmienia się z dyskiem', fingerprint(win) !== fingerprint(real) && fingerprint(win) === fingerprint(buildLayout(disk(), raw, ['C'])))

// Dysk danych i przywracanie
const d1 = disk({ number: 1, isSystem: false, isBoot: false, uniqueId: 'U2', sizeBytes: 100 * GiB })
const data: RawPartition[] = [
  { Disk: 1, Number: 1, Offset: MiB, Size: 40 * GiB, GptType: BASIC, Letter: 'E', Fs: 'NTFS', Free: 30 * GiB, Guid: '{a}' },
  { Disk: 1, Number: 2, Offset: MiB + 40 * GiB, Size: 20 * GiB, GptType: BASIC, Letter: 'F', Fs: 'NTFS', Free: 10 * GiB, Guid: '{b}' }
]
const two = buildLayout(d1, data)
const snap = (l: typeof two, savedAt: number) => ({ uniqueId: 'U2', sizeBytes: d1.sizeBytes, partitionStyle: 'GPT', savedAt, partitions: l.partitions.filter((p) => p.kind !== 'free') })
const noF = applyOp(two, { type: 'delete', offset: MiB + 40 * GiB })
check('usunięta do przywrócenia', lostPartitions(noF, [snap(two, 1)]).length === 1)
const back = lostPartitions(noF, [snap(two, 1)])[0]
check('przywrócenie', applyOp(noF, { type: 'restore', part: back }).partitions.filter((p) => p.kind !== 'free').length === 2)
check('E: rośnie w wolne miejsce', growLimit(noF, noF.partitions[0]) > 90 * GiB)
const grown = applyOp(noF, { type: 'resize', offset: MiB, size: 80 * GiB })
const shrunk = applyOp(grown, { type: 'resize', offset: MiB, size: 40 * GiB })
check('zajęte później = nie do przywrócenia', lostPartitions(shrunk, [snap(two, 1), snap(noF, 2), snap(grown, 3)]).length === 0)
check('inny dysk', lostPartitions({ ...noF, disk: { ...d1, uniqueId: 'X' } }, [snap(two, 1)]).length === 0)
const cleared = applyOp(two, { type: 'clear' })
check('czyszczenie: jedna wolna przestrzeń', cleared.partitions.length === 1 && dataLoss(two, [{ type: 'clear' }]).length === 2)
const mbr = buildLayout({ ...d1, partitionStyle: 'MBR' }, [{ Disk: 1, Number: 1, Offset: MiB, Size: 40 * GiB, MbrType: 5 }, { Disk: 1, Number: 2, Offset: 2 * MiB, Size: 10 * GiB, MbrType: 7, Fs: 'NTFS', Free: GiB }])
throws('MBR rozszerzona', () => applyOp(mbr, { type: 'resize', offset: 2 * MiB, size: 9 * GiB }), /rozszerzoną/)

console.log(failed ? `Nieudane: ${failed}` : 'Wszystko OK')
process.exit(failed ? 1 : 0)
