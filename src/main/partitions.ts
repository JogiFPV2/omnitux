import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type WebContents } from 'electron'
import type { DiskLayout, DiskPartition, OpResult, SizeLimits } from '../shared/types'
import {
  applyOp, dataLoss, fingerprint, gptForFs, growLimit, isExt, isLinuxFs, isNtfs, isWindowsDisk, lostPartitions, opsOnExisting, partBlock, PlanError, simulate, verifyAfter,
  WINDOWS_FS, type DiskPlan, type PartOp, type TableSnapshot
} from '../shared/partplan'
import { EXT_MIN, EXT_RESIZE } from './disk-scripts'
import { NATIVE_PS } from './disknative'
import { ensureDiskTools, formatLinux, guard, intArg, mountBare, ps, setOnline, takeDisks, unmountBare, UTF8, withoutWsl } from './diskops'
import { nextJobId } from './gui'
import { ensureHelper, exec, HELPER, wslRoot } from './isoinstall'
import { log } from './log'
import { powershell, readLayouts } from './system'
import { isCancelled, taskSender } from './tasks'
import { tr } from './i18n'

/**
 * Wykonanie planu zmian partycji. Kolejnosc ma chronic dane:
 *  1. plan jest liczony jeszcze raz na swiezo odczytanym dysku (inny stan niz w oknie = stop),
 *  2. wszystkie sprawdzenia (system plikow, otwarte pliki, najmniejszy rozmiar, WSL) sa PRZED pierwszym zapisem,
 *  3. przed kazda operacja zapisujemy uklad dysku, a PowerShell jeszcze raz sprawdza dysk i partycje,
 *  4. po kazdej operacji czytamy dysk i porownujemy z oczekiwanym stanem; roznica zatrzymuje reszte planu.
 */

type Out = (s: string) => void

const msg = (e: unknown) => (e instanceof PlanError ? tr(e.key, ...e.args) : e instanceof Error ? e.message : String(e))
const q = (s: string) => `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Kody bledow ze skryptow PowerShell (sam tekst Windows bywa w innym jezyku). */
function psError(e: unknown): Error {
  const m = msg(e)
  const code = m.match(/OMX:([a-z]+)/)?.[1]
  const text: Record<string, () => string> = {
    changed: () => tr('Dysk zmienił się od czasu przygotowania planu. Nic więcej nie zmieniam. Odśwież i przygotuj plan jeszcze raz.'),
    protected: () => tr('Ta partycja jest potrzebna Windowsowi.'),
    busy: () => tr('Na partycji są otwarte pliki. Zamknij programy i okna, które z niej korzystają, i spróbuj ponownie.'),
    errors: () => tr('Sprawdzenie systemu plików wykryło błędy. Najpierw napraw je w Windows (Właściwości dysku → Narzędzia → Sprawdź).'),
    battery: () => tr('Komputer działa na baterii i jest słabo naładowany. Podłącz zasilacz.')
  }
  return new Error(code && text[code] ? text[code]() : m)
}

async function run(script: string, timeoutMs = 0) {
  try {
    return await ps(script, timeoutMs)
  } catch (e) {
    throw psError(e)
  }
}

/** Jak run, ale dla skryptow z NOT_BUSY: partycje moze trzymac samo WSL. */
async function runFree(script: string) {
  try {
    return await withoutWsl(() => ps(script, 0))
  } catch (e) {
    throw psError(e)
  }
}

/** Poczatek kazdego skryptu: ten sam dysk, ta sama partycja, ten sam rozmiar. Ustawia $d i $p. */
function target(l: DiskLayout, p?: DiskPartition) {
  const n = l.disk.number
  return `${UTF8}
$d = Get-Disk -Number ${n}
if ([string]$d.UniqueId -cne ${q(l.disk.uniqueId ?? '')} -or $d.Size -ne ${l.disk.sizeBytes}) { throw 'OMX:changed' }
${p ? `$p = @(Get-Partition -DiskNumber ${n} | Where-Object { $_.Offset -eq ${p.offsetBytes} })
if ($p.Count -ne 1 -or $p[0].Size -ne ${p.sizeBytes} -or [string]$p[0].Guid -ne ${q(p.guid ?? '')}) { throw 'OMX:changed' }
$p = $p[0]` : ''}`
}

/** Dodatkowa blokada dla operacji, ktore usuwaja dane. */
const NOT_SYSTEM = `if ($p.IsBoot -or $p.IsSystem -or [string]$p.DriveLetter -eq $env:SystemDrive[0]) { throw 'OMX:protected' }`
/** Otwarte pliki na partycji: probujemy zablokowac wolumin. Wolumin bez systemu plikow nie ma czego blokowac. */
const NOT_BUSY = `$v = $null; try { $v = $p | Get-Volume -ErrorAction Stop } catch {}
if ($v -and $v.Path -and $v.FileSystemType -ne 'Unknown') {
${NATIVE_PS}
  $ok = $false; for ($i = 0; $i -lt 6 -and -not $ok; $i++) { $ok = [OmxDisk]::CanLock($v.Path); if (-not $ok) { Start-Sleep -Milliseconds 700 } }
  if (-not $ok) { throw 'OMX:busy' }
}`
/** Sprawdzenie NTFS bez odlaczania i bez restartu. */
const SCAN = `$r = $p | Get-Volume | Repair-Volume -Scan
if ([string]$r -ne 'NoErrorsFound') { throw 'OMX:errors' }`

async function current(disk: number): Promise<DiskLayout> {
  const { layouts } = await readLayouts()
  const l = layouts.find((x) => x.disk.number === disk)
  if (!l) throw new Error(tr('Nie widzę już dysku {0}.', disk))
  return l
}

/** Po odlaczeniu od WSL dysk wraca do Windows po chwili. */
async function settled(disk: number): Promise<DiskLayout> {
  let last: unknown
  for (let i = 0; i < 10; i++) {
    try {
      const l = await current(disk)
      if (!l.disk.isOffline) return l
    } catch (e) {
      last = e
    }
    await wait(1500)
  }
  throw last instanceof Error ? last : new Error(tr('Dysk jest w trybie offline.'))
}

// ---------- Kopie ukladu dysku ----------

const backupDir = () => join(app.getPath('userData'), 'partycje')
const KEEP = 200

async function readSnapshots(): Promise<TableSnapshot[]> {
  const out: TableSnapshot[] = []
  const names = await readdir(backupDir()).catch(() => [] as string[])
  for (const f of names.filter((x) => x.endsWith('.json'))) {
    try {
      const s = JSON.parse(await readFile(join(backupDir(), f), 'utf8')) as TableSnapshot
      if (s.uniqueId && Array.isArray(s.partitions)) out.push(s)
    } catch (e) {
      log('partycje: zla kopia', f, String(e))
    }
  }
  return out
}

async function saveSnapshot(l: DiskLayout) {
  if (!l.disk.uniqueId) return
  await mkdir(backupDir(), { recursive: true })
  const s: TableSnapshot = { uniqueId: l.disk.uniqueId, sizeBytes: l.disk.sizeBytes, partitionStyle: l.disk.partitionStyle, savedAt: Date.now(), partitions: l.partitions.filter((p) => p.kind !== 'free') }
  await writeFile(join(backupDir(), `${s.savedAt}-dysk${l.disk.number}.json`), JSON.stringify(s, null, 1))
  const all = (await readdir(backupDir())).filter((f) => f.endsWith('.json')).sort()
  for (const f of all.slice(0, Math.max(0, all.length - KEEP))) await rm(join(backupDir(), f), { force: true })
}

/** Surowa kopia tablicy partycji (pierwszy i ostatni 1 MiB dysku) dla programow ratunkowych. */
async function saveRaw(l: DiskLayout, out: Out) {
  await mkdir(backupDir(), { recursive: true })
  const file = join(backupDir(), `${Date.now()}-dysk${l.disk.number}`)
  await run(`${target(l)}
${NATIVE_PS}
[IO.File]::WriteAllBytes(${q(file + '-poczatek.bin')}, [OmxDisk]::Read(${l.disk.number}, 0, 1MB))
[IO.File]::WriteAllBytes(${q(file + '-koniec.bin')}, [OmxDisk]::Read(${l.disk.number}, ${l.disk.sizeBytes - 1024 * 1024}, 1MB))`, 60000)
  out(tr('Kopia tablicy partycji: {0}\n', backupDir()))
  const bins = (await readdir(backupDir())).filter((f) => f.endsWith('.bin')).sort()
  for (const f of bins.slice(0, Math.max(0, bins.length - 60))) await rm(join(backupDir(), f), { force: true })
}

export async function listPartitions(): Promise<{ ok: true; layouts: DiskLayout[]; usedLetters: string[] } | { ok: false; error: string }> {
  try {
    const r = await readLayouts()
    const snaps = await readSnapshots()
    return { ok: true, usedLetters: r.usedLetters, layouts: r.layouts.map((l) => ({ ...l, lost: l.disk.uniqueId ? lostPartitions(l, snaps) : [] })) }
  } catch (e) {
    return { ok: false, error: msg(e) }
  }
}

// ---------- Mozliwe rozmiary ----------

/** Podlacza caly dysk do WSL na czas pracy. */
async function withWsl<T>(disk: number, out: Out, work: () => Promise<T>): Promise<T> {
  await ensureHelper(out)
  await ensureDiskTools(out)
  await mountBare(disk, out)
  try {
    return await work()
  } finally {
    await unmountBare(disk, out)
  }
}

async function extMin(p: DiskPartition, out: Out) {
  const r = await exec('wsl.exe', wslRoot(HELPER, EXT_MIN, [p.guid ?? '']), out)
  if (r.code === 6) throw new Error(tr('System plików Linuxa ma błędy. Najpierw napraw go poleceniem e2fsck.'))
  const m = r.text.match(/@@MIN (\d+)/)
  if (r.code !== 0 || !m) throw new Error(tr('Nie udało się odczytać możliwych rozmiarów.'))
  // 5% zapasu, zeby system nie zostal bez wolnego miejsca.
  return Math.ceil(Number(m[1]) * 1.05)
}

export async function supportedSize(disk: number, offset: number): Promise<SizeLimits> {
  try {
    intArg(disk, 'disk')
    intArg(offset, 'offset', 1)
    const l = await current(disk)
    const p = l.partitions.find((x) => x.kind !== 'free' && x.offsetBytes === offset)
    if (!p) throw new PlanError('Tej partycji już nie ma na dysku.')
    const block = partBlock(l, p, 'resize')
    if (block) throw block
    if (isExt(p)) {
      const release = takeDisks()
      try {
        return { ok: true, min: await withWsl(disk, () => {}, () => extMin(p, () => {})), max: growLimit(l, p), blocker: null, hibernation: false }
      } finally {
        await settled(disk).catch(() => {})
        release()
      }
    }
    // Zdarzenie 259 (defrag) podaje plik, ktorego Windows nie umie przesunac i ktory wyznacza najmniejszy rozmiar.
    const out = await run(`${target(l, p)}
$t = (Get-Date).AddSeconds(-2)
$s = $p | Get-PartitionSupportedSize
Write-Output ('@@SIZE ' + $s.SizeMin + ' ' + $s.SizeMax)
$e = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Id = 259; StartTime = $t } -MaxEvents 1 -ErrorAction SilentlyContinue
if ($e -and $e.Message -match '(\\\\[^\\r\\n]*?)::\\$') { Write-Output ('@@FILE ' + $Matches[1]) }
if ($p.IsBoot -and (Get-Item -LiteralPath ($env:SystemDrive + '\\hiberfil.sys') -Force -ErrorAction SilentlyContinue)) { Write-Output '@@HIB' }`, 180000)
    const m = out.match(/@@SIZE (\d+) (\d+)/)
    if (!m) throw new Error(tr('Nie udało się odczytać możliwych rozmiarów.'))
    return { ok: true, min: Number(m[1]), max: Math.min(growLimit(l, p), Math.max(p.sizeBytes, Number(m[2]))), blocker: out.match(/@@FILE ([^\r\n]+)/)?.[1] ?? null, hibernation: out.includes('@@HIB') }
  } catch (e) {
    return { ok: false, error: msg(e) }
  }
}

/** Dysk, ktory zostal wylaczony (np. po zamknieciu aplikacji w trakcie pracy w WSL). */
export async function onlineDisk(disk: number): Promise<OpResult> {
  try {
    intArg(disk, 'disk')
    const release = takeDisks()
    try {
      return (await setOnline(disk)) ? { ok: true } : { ok: false, error: tr('Dysk jest w trybie offline.') }
    } finally {
      release()
    }
  } catch (e) {
    return { ok: false, error: msg(e) }
  }
}

/** Wylaczenie hibernacji usuwa hiberfil.sys od razu, bez restartu. */
export async function hibernateOff(): Promise<OpResult> {
  const r = await powershell('powercfg.exe /hibernate off; exit $LASTEXITCODE', 30000)
  return r.code === 0 ? { ok: true } : { ok: false, error: (r.stderr || r.stdout).trim() || tr('Polecenie PowerShell nie powiodło się.') }
}

// ---------- Plan ----------

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`

function opLabel(l: DiskLayout, op: PartOp): string {
  const p = 'offset' in op ? l.partitions.find((x) => x.kind !== 'free' && x.offsetBytes === op.offset) : undefined
  const name = p ? (p.driveLetter ? `${p.driveLetter}:` : p.label || `#${p.number}`) : ''
  switch (op.type) {
    case 'clear': return tr('Czyszczenie dysku {0}', l.disk.number)
    case 'create': return tr('Nowa partycja {0}', gb(op.size))
    case 'restore': return tr('Przywracanie partycji {0}', op.part.label || gb(op.part.size))
    case 'delete': return tr('Usuwanie partycji {0}', name)
    case 'format': return tr('Formatowanie partycji {0}', name)
    case 'resize': return tr('Zmiana rozmiaru partycji {0}', name)
    case 'label': return tr('Zmiana etykiety {0}', name)
    case 'letter': return tr('Zmiana litery {0}', name)
  }
}

/** Czy operacja wymaga podlaczenia dysku do WSL. */
function needsWsl(l: DiskLayout, op: PartOp) {
  if (op.type === 'create' || op.type === 'format') return isLinuxFs(op.fs)
  return op.type === 'resize' && l.partitions.some((p) => p.offsetBytes === op.offset && isExt(p))
}

/** Wszystko, co moze sie nie udac, sprawdzamy przed pierwsza zmiana. Ten krok niczego nie zapisuje na dysku. */
async function preflight(l: DiskLayout, ops: PartOp[], out: Out) {
  if (ops.some((o) => o.type === 'resize')) {
    await run(`${UTF8}
$b = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
if ($b.Count -and $b[0].BatteryStatus -eq 1 -and $b[0].EstimatedChargeRemaining -lt 50) { throw 'OMX:battery' }`, 60000)
  }
  const existing = opsOnExisting(l, ops)
  const wslOps = ops.some((o, i) => needsWsl(simulate(l, ops.slice(0, i)), o))
  for (const op of existing) {
    if (op.type === 'clear') {
      for (const p of l.partitions.filter((x) => x.kind !== 'free')) await runFree(`${target(l, p)}\n${NOT_SYSTEM}\n${NOT_BUSY}`)
      continue
    }
    const p = l.partitions.find((x) => 'offset' in op && x.offsetBytes === op.offset && x.kind !== 'free')!
    if (op.type === 'delete' || op.type === 'format') {
      out(tr('Sprawdzam, czy partycja {0} nie jest używana…\n', p.driveLetter ? `${p.driveLetter}:` : `#${p.number}`))
      await runFree(`${target(l, p)}\n${NOT_SYSTEM}\n${NOT_BUSY}`)
    }
    if (op.type === 'resize' && isNtfs(p)) {
      out(tr('Sprawdzam system plików {0} (na dużym dysku może to potrwać kilka minut)…\n', p.driveLetter ? `${p.driveLetter}:` : `#${p.number}`))
      await run(`${target(l, p)}\n${SCAN}`)
      if (op.size < p.sizeBytes) {
        const res = await run(`${target(l, p)}\n$s = $p | Get-PartitionSupportedSize\nWrite-Output ('@@MIN ' + $s.SizeMin)`)
        const min = Number(res.match(/@@MIN (\d+)/)?.[1] ?? NaN)
        if (!(min <= op.size)) throw new Error(tr('Tę partycję można zmniejszyć najwyżej do {0}.', gb(min)))
      }
    }
  }
  if (wslOps) {
    await withWsl(l.disk.number, out, async () => {
      for (const op of existing) {
        if (op.type !== 'resize') continue
        const p = l.partitions.find((x) => x.offsetBytes === op.offset && x.kind !== 'free')!
        if (!isExt(p)) continue
        const min = await extMin(p, out)
        if (min > op.size) throw new Error(tr('Tę partycję można zmniejszyć najwyżej do {0}.', gb(min)))
      }
    })
  }
}

const isWinFs = (fs: string) => fs in WINDOWS_FS

/** Jedna operacja na dysku w stanie l (swiezo odczytanym). */
async function execute(l: DiskLayout, op: PartOp, out: Out) {
  const n = l.disk.number
  const gpt = l.disk.partitionStyle === 'GPT'
  if (op.type === 'clear') {
    await run(`${guard(n)}
${target(l)}
if ($d.IsOffline) { Set-Disk -Number ${n} -IsOffline $false }
if ($d.IsReadOnly) { Set-Disk -Number ${n} -IsReadOnly $false }
if ($d.PartitionStyle -ne 'RAW') { Clear-Disk -Number ${n} -RemoveData -RemoveOEM -Confirm:$false }
if ((Get-Disk -Number ${n}).PartitionStyle -eq 'RAW') { Initialize-Disk -Number ${n} -PartitionStyle GPT }
elseif ((Get-Disk -Number ${n}).PartitionStyle -ne 'GPT') { Set-Disk -Number ${n} -PartitionStyle GPT }
Get-Partition -DiskNumber ${n} -ErrorAction SilentlyContinue | Remove-Partition -Confirm:$false`)
    return
  }
  if (op.type === 'restore') {
    const r = op.part
    const guid = /^\{[0-9a-f-]{36}\}$/i
    if (gpt && !guid.test(r.gptType ?? '')) throw new PlanError('Nieprawidłowy parametr: {0}', ['gptType'])
    // Nie New-Partition: zeruje ona pierwsze sektory, czyli niszczy system plikow, ktory chcemy odzyskac.
    await run(`${target(l)}
${NATIVE_PS}
[OmxDisk]::AddEntry(${n}, ${intArg(r.offset, 'offset', 1)}, ${intArg(r.size, 'size', 1)}, '${gpt ? r.gptType : ''}', '${gpt && guid.test(r.guid ?? '') ? r.guid : ''}', ${gpt ? 0 : intArg(r.mbrType ?? 7, 'mbrType', 1) & 255})
Update-Disk -Number ${n} -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$p = Get-Partition -DiskNumber ${n} | Where-Object { $_.Offset -eq ${r.offset} }
if ('${r.kind}' -eq 'basic' -and (-not $p.DriveLetter -or [int]$p.DriveLetter -eq 0)) { $p | Add-PartitionAccessPath -AssignDriveLetter -ErrorAction SilentlyContinue }`)
    const back = (await settled(n)).partitions.find((x) => x.kind !== 'free' && x.offsetBytes === r.offset)
    if (back && back.fileSystem !== r.fs) {
      // Same wpisy w tablicy: ani dodanie, ani usuniecie nie rusza danych.
      await run(`${target(l, back)}\n$p | Remove-Partition -Confirm:$false`)
      throw new Error(tr('W tym miejscu nie ma już danych tej partycji, więc nie da się jej przywrócić.'))
    }
    return
  }
  if (op.type === 'create') {
    // Niczego nie formatujemy, dopoki nowa partycja nie lezy dokladnie tam, gdzie wolne miejsce z planu.
    const letter = op.letter === null ? '' : op.letter ? `$np | Set-Partition -NewDriveLetter ${op.letter}` : '$np | Add-PartitionAccessPath -AssignDriveLetter'
    const res = await run(`${target(l)}
$np = New-Partition -DiskNumber ${n} -Offset ${op.offset} -Size ${op.size} ${gpt ? `-GptType '${gptForFs(op.fs)}'` : `-MbrType ${op.fs === 'fat32' ? 'FAT32' : 'IFS'}`}
if ($np.Offset -ne ${op.offset} -or $np.Size -gt ${op.size}) { $np | Remove-Partition -Confirm:$false; throw 'OMX:changed' }
${isWinFs(op.fs) ? `$np | Format-Volume -FileSystem ${WINDOWS_FS[op.fs]} -NewFileSystemLabel ${q(op.label)} -Confirm:$false | Out-Null
${letter}` : ''}
Write-Output ('@@GUID ' + $np.Guid)`)
    if (isLinuxFs(op.fs)) await formatLinux(n, res.match(/@@GUID (\S*)/)?.[1] ?? '', op.fs, op.label, out)
    return
  }

  const p = l.partitions.find((x) => x.kind !== 'free' && x.offsetBytes === op.offset)
  if (!p) throw new PlanError('Tej partycji już nie ma na dysku.')
  const head = target(l, p)
  switch (op.type) {
    case 'delete':
      await runFree(`${head}\n${NOT_SYSTEM}\n${NOT_BUSY}\n$p | Remove-Partition -Confirm:$false`)
      return
    case 'format': {
      const type = gptForFs(op.fs)
      const retype = gpt && (p.gptType ?? '').toLowerCase() !== type
      await runFree(`${head}
${NOT_SYSTEM}
${NOT_BUSY}
${isLinuxFs(op.fs) ? `foreach ($a in @($p.AccessPaths | Where-Object { $_ -match '^[A-Z]:' })) { $p | Remove-PartitionAccessPath -AccessPath $a }` : ''}
${retype ? `$p | Set-Partition -GptType '${type}'` : ''}
${isWinFs(op.fs) ? `$np = Get-Partition -DiskNumber ${n} | Where-Object { $_.Offset -eq ${p.offsetBytes} }
$np | Format-Volume -FileSystem ${WINDOWS_FS[op.fs]} -NewFileSystemLabel ${q(op.label)} -Confirm:$false -Force | Out-Null
$np = Get-Partition -DiskNumber ${n} | Where-Object { $_.Offset -eq ${p.offsetBytes} }
if (-not $np.DriveLetter -or [int]$np.DriveLetter -eq 0) { $np | Add-PartitionAccessPath -AssignDriveLetter -ErrorAction SilentlyContinue }` : ''}`)
      if (isLinuxFs(op.fs)) await formatLinux(n, p.guid ?? '', op.fs, op.label, out)
      return
    }
    case 'resize':
      if (isExt(p)) {
        if (isWindowsDisk(l) || !/^\{?[0-9a-f-]{36}\}?$/i.test(p.guid ?? '')) throw new PlanError('Partycje Linuxa zmieniam tylko na dyskach GPT.')
        await withWsl(n, out, async () => {
          const r = await exec('wsl.exe', wslRoot(HELPER, EXT_RESIZE, [p.guid!, String(p.sizeBytes), String(op.size)]), out)
          if (r.code !== 0) throw new Error(tr('Zmiana rozmiaru partycji Linuxa nie powiodła się (szczegóły w dzienniku).'))
        })
      } else await run(`${head}\n$p | Resize-Partition -Size ${op.size}`)
      return
    case 'label':
      await run(`${head}\n$p | Get-Volume | Set-Volume -NewFileSystemLabel ${q(op.label)}`)
      return
    case 'letter':
      await run(`${head}\n${NOT_SYSTEM}\n${op.letter ? `$p | Set-Partition -NewDriveLetter ${op.letter}` : `$p | Remove-PartitionAccessPath -AccessPath ($p.DriveLetter + ':\\')`}`)
  }
}

export function applyPlan(sender: WebContents, plan: DiskPlan): number {
  intArg(plan?.disk, 'disk')
  if (!Array.isArray(plan.ops) || !plan.ops.length || plan.ops.length > 50) throw new Error(tr('Nieprawidłowy parametr: {0}', 'ops'))
  const release = takeDisks()
  const id = nextJobId()
  const labels = [tr('Sprawdzenie dysku'), tr('Kopia tablicy partycji'), ...plan.ops.map(() => ''), tr('Kontrola po zmianach')]
  let send: (ch: string, ...a: unknown[]) => void = () => {}
  const out: Out = (s) => send('job:output', s)
  // Anulowanie dziala miedzy operacjami; rozpoczeta operacja zawsze konczy sie sama (takze przy zamykaniu aplikacji).
  let finished!: Promise<void>
  send = taskSender(sender, id, { kind: 'disk-op', title: tr('Zmiany na dysku {0}', plan.disk), cancel: () => finished }, labels)

  finished = (async () => {
    let i = 0
    let changed = 0
    const step = async (label: string, work: () => Promise<void>) => {
      if (isCancelled(id)) throw new Error(tr('Anulowano.'))
      labels[i] = label
      out(`\n>>> [${i + 1}/${labels.length}] ${label}\n`)
      send('job:step', i, 'running')
      await work()
      send('job:step', i, 'ok')
      i++
    }
    try {
      let l!: DiskLayout
      await step(labels[0], async () => {
        l = await current(plan.disk)
        if (!l.disk.uniqueId) throw new Error(tr('Windows nie podaje identyfikatora tego dysku, więc nie mogę go bezpiecznie zmieniać.'))
        if (fingerprint(l) !== plan.base) throw new Error(tr('Dysk zmienił się od czasu przygotowania planu. Nic więcej nie zmieniam. Odśwież i przygotuj plan jeszcze raz.'))
        simulate(l, plan.ops)
        if (dataLoss(l, plan.ops).length && plan.confirm !== String(plan.disk)) throw new Error(tr('Potwierdź numer dysku.'))
        const snaps = await readSnapshots()
        for (const op of plan.ops) {
          // Przywracamy tylko partycje, ktore sami znamy z kopii.
          if (op.type === 'restore' && !lostPartitions(l, snaps).some((x) => x.offset === op.part.offset && x.size === op.part.size && x.gptType === op.part.gptType && x.mbrType === op.part.mbrType && x.fs === op.part.fs)) throw new PlanError('To miejsce na dysku nie jest wolne.')
        }
        await preflight(l, plan.ops, out)
        const again = await settled(plan.disk)
        if (fingerprint(again) !== plan.base) throw new Error(tr('Dysk zmienił się od czasu przygotowania planu. Nic więcej nie zmieniam. Odśwież i przygotuj plan jeszcze raz.'))
        l = again
      })
      await step(labels[1], () => saveRaw(l, out))
      for (const op of plan.ops) {
        await step(opLabel(l, op), async () => {
          applyOp(l, op)
          await saveSnapshot(l)
          changed++
          await execute(l, op, out)
          const after = await settled(plan.disk)
          const diff = verifyAfter(l, op, after)
          if (diff) {
            log('partycje', 'kontrola', op, diff)
            throw new Error(tr('Dysk po operacji wygląda inaczej niż w planie ({0}). Zatrzymuję resztę zmian.', diff))
          }
          l = after
        })
      }
      await step(labels[labels.length - 1], async () => {
        // Partycje ze zmienionym rozmiarem sprawdzamy jeszcze raz.
        for (const o of new Set(plan.ops.filter((x) => x.type === 'resize').map((x) => (x as { offset: number }).offset))) {
          const p = l.partitions.find((x) => x.kind !== 'free' && x.offsetBytes === o)
          if (p && isNtfs(p)) await run(`${target(l, p)}\n${SCAN}`)
        }
      })
      out(tr('Gotowe.\n'))
      send('job:done', { ok: true })
    } catch (e) {
      const text = isCancelled(id) ? tr('Anulowano.') : msg(e)
      const note = changed ? tr('Wykonane wcześniej operacje zostają, reszta planu nie ruszyła.') : tr('Na dysku nic się nie zmieniło.')
      log('partycje', plan.disk, 'krok', i, text)
      out(`!!! ${text}\n${note}\n`)
      send('job:step', i, 'error')
      for (let j = i + 1; j < labels.length; j++) send('job:step', j, 'skipped')
      send('job:done', { ok: false, error: `${text} ${note}` })
    }
  })().finally(release)
  return id
}
