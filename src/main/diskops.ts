import type { WebContents } from 'electron'
import type { DiskInstallOptions, PartitionFs } from '../shared/types'
import { powershell } from './system'
import { exec, wslRoot, HELPER, ensureHelper, detect, specs } from './isoinstall'
import { DISK_INSTALL, FORMAT_PART } from './disk-scripts'
import { EFI_PS, loadOption } from './efi'
import { findKernel, findBootPackages } from './isofs'
import { nextJobId } from './gui'
import { isCancelled, taskSender } from './tasks'
import type { ChildProcess } from 'node:child_process'
import { log } from './log'
import { tr } from './i18n'

/**
 * Operacje na dyskach fizycznych. Zasada: dysk z Windowsem (systemowy albo rozruchowy) jest zawsze odrzucany,
 * sprawdzamy to w PowerShell tuz przed kazda zmiana, a nie na podstawie danych z okna.
 */

type Out = (s: string) => void

const GPT = {
  efi: '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}',
  basic: '{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}',
  linux: '{0fc63daf-8483-4772-8e79-3d69d8477de4}',
  swap: '{0657fd6d-a4ab-43c4-84e5-0933c84b4f4f}'
}
const WINDOWS_FS: Partial<Record<PartitionFs, string>> = { ntfs: 'NTFS', exfat: 'exFAT', fat32: 'FAT32' }
const LINUX_FS: PartitionFs[] = ['ext4', 'btrfs', 'xfs', 'swap']
const LABEL_RE = /^[\p{L}\p{N} ._-]{0,32}$/u

const UTF8 = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue";'

/** Fragment PowerShell, ktory przerywa, jesli dysk jest dyskiem Windows. */
function guard(disk: number) {
  return `${UTF8}
$d = Get-Disk -Number ${disk}
if ($d.IsSystem -or $d.IsBoot) { throw 'Ten dysk zawiera Windows. OMNITUX go nie zmienia.' }
$win = (Get-Partition -DriveLetter $env:SystemDrive[0] -ErrorAction SilentlyContinue).DiskNumber
if ($win -eq ${disk}) { throw 'Ten dysk zawiera Windows. OMNITUX go nie zmienia.' }
`
}

function intArg(n: unknown, name: string, min = 0) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min) throw new Error(tr('Nieprawidłowy parametr: {0}', name))
  return n
}

/** Etykieta trafia do PowerShell w pojedynczych cudzyslowach; dopuszczamy tylko bezpieczne znaki. */
function labelArg(label: string) {
  if (!LABEL_RE.test(label)) throw new Error(tr('Etykieta: litery, cyfry, spacja, kropka, „-” i „_”, do 32 znaków.'))
  return label.replace(/'/g, "''")
}

async function ps(script: string, timeoutMs = 120000) {
  const r = await powershell(script, timeoutMs)
  const err = r.stderr.replace(/\r/g, '').trim()
  if (r.code !== 0) {
    // Pierwsza sensowna linia bledu PowerShell, bez sciezek skryptu.
    const msg = err.split('\n').find((l) => l.trim() && !/^\s*(At line|\+|CategoryInfo|FullyQualifiedErrorId)/.test(l)) ?? err
    throw new Error(msg.trim() || tr('Polecenie PowerShell nie powiodło się.'))
  }
  return r.stdout
}

const physical = (disk: number) => `\\\\.\\PHYSICALDRIVE${disk}`

/** Formatowanie partycji systemem Linuxa: dysk podlaczony do WSL na chwile (wsl --mount --bare). */
async function formatLinux(disk: number, partGuid: string, fs: PartitionFs, label: string, out: Out) {
  if (!/^\{?[0-9a-f-]{36}\}?$/i.test(partGuid)) throw new Error(tr('Formatowanie systemem Linuxa działa tylko na dyskach GPT.'))
  await ensureHelper(out)
  await ensureDiskTools(out)
  out(tr('Podłączam dysk do WSL…\n'))
  const m = await exec('wsl.exe', ['--mount', physical(disk), '--bare'], out)
  if (m.code !== 0) throw new Error(tr('wsl --mount nie powiódł się. Zamknij programy, które używają tego dysku.'))
  try {
    const r = await exec('wsl.exe', wslRoot(HELPER, FORMAT_PART, [partGuid, fs, label]), out)
    if (r.code !== 0) throw new Error(tr('Formatowanie nie powiodło się (szczegóły w dzienniku).'))
  } finally {
    await exec('wsl.exe', ['--unmount', physical(disk)], out)
  }
}

/** Narzedzia do systemow plikow w pomocniku. */
export async function ensureDiskTools(out: Out) {
  const ok = await exec('wsl.exe', wslRoot(HELPER, 'command -v mkfs.ext4 && command -v mkfs.vfat && command -v mkfs.btrfs && command -v mkfs.xfs && command -v lsblk && command -v blkid'))
  if (ok.code === 0) return
  out(tr('Instaluję narzędzia do dysków w pomocniku (e2fsprogs, dosfstools, btrfs-progs, xfsprogs)…\n'))
  const r = await exec('wsl.exe', wslRoot(HELPER, 'apk update >/dev/null && apk add --no-cache e2fsprogs dosfstools btrfs-progs xfsprogs util-linux lsblk blkid'), out)
  if (r.code !== 0) throw new Error(tr('Nie udało się doinstalować narzędzi w pomocniku (potrzebny internet w WSL).'))
}

/** Uruchamia operacje jako zadanie z dziennikiem (job:output, job:done). */
function job(sender: WebContents, name: string, run: (out: Out) => Promise<void>, title = name): number {
  const id = nextJobId()
  const send = taskSender(sender, id, { kind: 'disk-op', title })
  const out: Out = (s) => send('job:output', s)
  run(out)
    .then(() => {
      out(tr('Gotowe.\n'))
      send('job:done', { ok: true })
    })
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e)
      log('disk', name, msg)
      out(`!!! ${msg}\n`)
      send('job:done', { ok: false, error: msg })
    })
  return id
}

// ---------- Partycje ----------

export function clearDisk(sender: WebContents, disk: number) {
  intArg(disk, 'disk')
  return job(sender, 'clear', async (out) => {
    out(tr('Czyszczę dysk {0} i tworzę pustą tablicę GPT…\n', disk))
    await ps(`${guard(disk)}
if ($d.IsOffline) { Set-Disk -Number ${disk} -IsOffline $false }
if ($d.IsReadOnly) { Set-Disk -Number ${disk} -IsReadOnly $false }
if ($d.PartitionStyle -ne 'RAW') { Clear-Disk -Number ${disk} -RemoveData -RemoveOEM -Confirm:$false }
Initialize-Disk -Number ${disk} -PartitionStyle GPT`)
  }, tr('Czyszczenie dysku {0}', disk))
}

export function createPartition(sender: WebContents, disk: number, sizeBytes: number | null, fs: PartitionFs, label: string) {
  intArg(disk, 'disk')
  if (sizeBytes !== null) intArg(sizeBytes, 'size', 16 * 1024 * 1024)
  const l = labelArg(label)
  if (!WINDOWS_FS[fs] && !LINUX_FS.includes(fs) && fs !== 'none') throw new Error(tr('Nieznany system plików.'))
  const type = fs === 'swap' ? GPT.swap : LINUX_FS.includes(fs) ? GPT.linux : GPT.basic
  return job(sender, 'create', async (out) => {
    out(tr('Tworzę partycję na dysku {0}…\n', disk))
    const size = sizeBytes === null ? '-UseMaximumSize' : `-Size ${sizeBytes}`
    const res = await ps(`${guard(disk)}
if ($d.PartitionStyle -eq 'RAW') { Initialize-Disk -Number ${disk} -PartitionStyle GPT; $d = Get-Disk -Number ${disk} }
if ($d.PartitionStyle -eq 'GPT') { $p = New-Partition -DiskNumber ${disk} ${size} -GptType '${type}' }
elseif ('${type}' -ne '${GPT.basic}') { throw 'Partycje Linuxa tworzę tylko na dyskach GPT. Najpierw wyczyść dysk.' }
else { $p = New-Partition -DiskNumber ${disk} ${size} }
${WINDOWS_FS[fs] ? `$p | Format-Volume -FileSystem ${WINDOWS_FS[fs]} -NewFileSystemLabel '${l}' -Confirm:$false | Out-Null
$p | Add-PartitionAccessPath -AssignDriveLetter -ErrorAction SilentlyContinue` : ''}
Write-Output ('@@PART ' + $p.PartitionNumber + ' ' + $p.Guid)`)
    const m = res.match(/@@PART (\d+) (\S*)/)
    if (!m) throw new Error(tr('Nie udało się odczytać nowej partycji.'))
    out(tr('Partycja #{0} utworzona.\n', m[1]))
    if (LINUX_FS.includes(fs)) await formatLinux(disk, m[2], fs, label, out)
  }, tr('Nowa partycja na dysku {0}', disk))
}

export function deletePartition(sender: WebContents, disk: number, part: number) {
  intArg(disk, 'disk')
  intArg(part, 'partition', 1)
  return job(sender, 'delete', async (out) => {
    out(tr('Usuwam partycję #{0} z dysku {1}…\n', part, disk))
    await ps(`${guard(disk)}
Remove-Partition -DiskNumber ${disk} -PartitionNumber ${part} -Confirm:$false`)
  }, tr('Usuwanie partycji {0}', part))
}

export function formatPartition(sender: WebContents, disk: number, part: number, fs: PartitionFs, label: string) {
  intArg(disk, 'disk')
  intArg(part, 'partition', 1)
  const l = labelArg(label)
  if (!WINDOWS_FS[fs] && !LINUX_FS.includes(fs)) throw new Error(tr('Nieznany system plików.'))
  return job(sender, 'format', async (out) => {
    out(tr('Formatuję partycję #{0} na dysku {1}…\n', part, disk))
    const type = fs === 'swap' ? GPT.swap : LINUX_FS.includes(fs) ? GPT.linux : GPT.basic
    const res = await ps(`${guard(disk)}
$p = Get-Partition -DiskNumber ${disk} -PartitionNumber ${part}
if ($d.PartitionStyle -eq 'GPT' -and $p.GptType -ne '${type}') {
  $p | Get-PartitionAccessPath -ErrorAction SilentlyContinue | Where-Object { $_ -match '^[A-Z]:\\\\$' } | ForEach-Object { Remove-PartitionAccessPath -DiskNumber ${disk} -PartitionNumber ${part} -AccessPath $_ -ErrorAction SilentlyContinue }
  Set-Partition -DiskNumber ${disk} -PartitionNumber ${part} -GptType '${type}'
}
${WINDOWS_FS[fs] ? `Format-Volume -Partition (Get-Partition -DiskNumber ${disk} -PartitionNumber ${part}) -FileSystem ${WINDOWS_FS[fs]} -NewFileSystemLabel '${l}' -Confirm:$false -Force | Out-Null
Get-Partition -DiskNumber ${disk} -PartitionNumber ${part} | Where-Object { -not $_.DriveLetter } | Add-PartitionAccessPath -AssignDriveLetter -ErrorAction SilentlyContinue` : ''}
Write-Output ('@@GUID ' + $p.Guid)`)
    if (LINUX_FS.includes(fs)) {
      const g = res.match(/@@GUID (\S*)/)?.[1] ?? ''
      await formatLinux(disk, g, fs, label, out)
    }
  }, tr('Formatowanie partycji {0}', part))
}

/** Zmiana rozmiaru dziala dla partycji z systemem plikow Windows (NTFS) i dla pustych partycji. */
export function resizePartition(sender: WebContents, disk: number, part: number, sizeBytes: number) {
  intArg(disk, 'disk')
  intArg(part, 'partition', 1)
  intArg(sizeBytes, 'size', 16 * 1024 * 1024)
  return job(sender, 'resize', async (out) => {
    out(tr('Zmieniam rozmiar partycji #{0}…\n', part))
    await ps(`${guard(disk)}
$s = Get-PartitionSupportedSize -DiskNumber ${disk} -PartitionNumber ${part}
$want = [UInt64]${sizeBytes}
if ($want -lt $s.SizeMin) { throw ('Za mało. Najmniejszy możliwy rozmiar: {0:N1} GB' -f ($s.SizeMin / 1GB)) }
if ($want -gt $s.SizeMax) { $want = $s.SizeMax }
Resize-Partition -DiskNumber ${disk} -PartitionNumber ${part} -Size $want`, 600000)
  }, tr('Zmiana rozmiaru partycji {0}', part))
}

/** Najmniejszy i najwiekszy mozliwy rozmiar partycji (do okna zmiany rozmiaru). */
export async function supportedSize(disk: number, part: number) {
  intArg(disk, 'disk')
  intArg(part, 'partition', 1)
  try {
    const out = await ps(`${guard(disk)}
$s = Get-PartitionSupportedSize -DiskNumber ${disk} -PartitionNumber ${part}
Write-Output ('@@SIZE ' + $s.SizeMin + ' ' + $s.SizeMax)`)
    const m = out.match(/@@SIZE (\d+) (\d+)/)
    if (!m) throw new Error(tr('Nie udało się odczytać możliwych rozmiarów.'))
    return { ok: true as const, min: Number(m[1]), max: Number(m[2]) }
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) }
  }
}

// ---------- Instalacja na dysk ----------

const LOCALE_RE = /^[a-z]{2,3}_[A-Z]{2}\.UTF-8$/
const TZ_RE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/
const KM_RE = /^[a-z]{2,8}(?:-[a-z0-9]+)?$/
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/

export function validateDiskOptions(o: DiskInstallOptions) {
  intArg(o.disk, 'disk')
  if (!USER_RE.test(o.user) || o.user === 'root') throw new Error(tr('Nieprawidłowa nazwa użytkownika.'))
  if (!HOST_RE.test(o.hostname)) throw new Error(tr('Nazwa komputera: litery, cyfry i „-”, do 63 znaków.'))
  if (!o.password || /[\r\n:]/.test(o.password)) throw new Error(tr('Podaj hasło (bez dwukropka i nowej linii).'))
  if (!LOCALE_RE.test(o.locale)) throw new Error(tr('Język w formacie np. pl_PL.UTF-8.'))
  if (!TZ_RE.test(o.timezone)) throw new Error(tr('Strefa czasowa w formacie np. Europe/Warsaw.'))
  if (!KM_RE.test(o.keymap)) throw new Error(tr('Układ klawiatury, np. pl.'))
  if (o.confirm !== String(o.disk)) throw new Error(tr('Potwierdź numer dysku.'))
}

/** Nazwa wpisu w menu startowym i folderu w EFI (bez spacji). */
export function bootId(name: string) {
  const id = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)
  return id || 'Linux'
}

interface Step {
  label: string
  run(out: Out): Promise<void>
}

export function installToDisk(sender: WebContents, o: DiskInstallOptions): number {
  validateDiskOptions(o)
  const id = nextJobId()
  const ctl: { child: ChildProcess | null } = { child: null }
  let current = 0
  // eslint-disable-next-line prefer-const
  let send: (ch: string, ...a: unknown[]) => void = () => {}
  const out: Out = (s) => send('job:output', s)
  const run = (file: string, args: string[], o2?: Out, stdin?: string) => exec(file, args, o2, stdin, ctl)
  let info: Awaited<ReturnType<typeof detect>>['info'] | null = null
  let layout: Awaited<ReturnType<typeof detect>>['layout'] | null = null
  let kernel = '-'
  let debs = '-'
  let parts: { esp: PartInfo; root: PartInfo } | null = null
  let efiFile = ''
  let mounted = false
  let name = 'Linux'

  const steps: Step[] = [
    {
      label: tr('Odczyt ISO i sprawdzenie komputera'),
      run: async (out) => {
        ;({ info, layout } = await detect(o.iso, out))
        if (info.family !== 'debian' && info.family !== 'arch') throw new Error(tr('Instalacja na dysk obsługuje na razie rodziny Debian/Ubuntu i Arch. Ten system ({0}) możesz zainstalować w WSL.', info.name))
        const k = await findKernel(o.iso, layout.kind)
        if (!k) throw new Error(tr('Nie znalazłem jądra Linuxa w tym ISO.'))
        kernel = `${k.offset}:${k.size}`
        if (info.family === 'debian') {
          const pk = await findBootPackages(o.iso)
          if (pk.length) {
            debs = pk.map((e) => `${e.offset}:${e.size}:${e.name}`).join(',')
            out(tr('Pakiety startowe w ISO: {0}\n', pk.length))
          }
        }
        name = info.name.replace(/\s*\(.*\)\s*/g, ' ').trim() || 'Linux'
        out(tr('Jądro: {0}\n', k.name))
        const fw = await ps(`${UTF8}
$sb = $null
try { $sb = Confirm-SecureBootUEFI } catch { $sb = 'none' }
Write-Output ('@@SB ' + $sb)`)
        const sb = fw.match(/@@SB (\S+)/)?.[1] ?? ''
        if (sb === 'none') throw new Error(tr('Ten komputer nie uruchamia się w trybie UEFI. Instalacja na dysk wymaga UEFI.'))
        if (sb === 'True') {
          if (info.family === 'arch') throw new Error(tr('Secure Boot jest włączony, a ten system nie ma podpisanego programu startowego. Wyłącz Secure Boot w BIOS albo wybierz Ubuntu lub Debiana.'))
          out(tr('Secure Boot jest włączony. Użyję podpisanego programu startowego (shim), jeśli jest w obrazie.\n'))
        }
      }
    },
    {
      label: tr('Przygotowanie dysku (EFI + ext4)'),
      run: async (out) => {
        out(tr('Czyszczę dysk {0}…\n', o.disk))
        const res = await ps(`${guard(o.disk)}
if ($d.Size -lt 20GB) { throw 'Dysk jest za mały. Potrzeba co najmniej 20 GB.' }
if ($d.IsOffline) { Set-Disk -Number ${o.disk} -IsOffline $false }
if ($d.IsReadOnly) { Set-Disk -Number ${o.disk} -IsReadOnly $false }
if ($d.PartitionStyle -ne 'RAW') { Clear-Disk -Number ${o.disk} -RemoveData -RemoveOEM -Confirm:$false }
Initialize-Disk -Number ${o.disk} -PartitionStyle GPT
$e = New-Partition -DiskNumber ${o.disk} -Size 512MB -GptType '${GPT.efi}'
$r = New-Partition -DiskNumber ${o.disk} -UseMaximumSize -GptType '${GPT.linux}'
$ss = (Get-Disk -Number ${o.disk}).LogicalSectorSize
foreach ($p in @($e, $r)) { Write-Output ('@@P ' + $p.PartitionNumber + ' ' + $p.Offset + ' ' + $p.Size + ' ' + $p.Guid + ' ' + $ss) }`, 300000)
        const rows = [...res.matchAll(/@@P (\d+) (\d+) (\d+) (\{[0-9a-f-]+\}) (\d+)/gi)].map((m) => ({ number: Number(m[1]), offset: BigInt(m[2]), size: BigInt(m[3]), guid: m[4], sector: BigInt(m[5]) }))
        if (rows.length !== 2) throw new Error(tr('Nie udało się utworzyć partycji.'))
        parts = { esp: rows[0], root: rows[1] }
        out(tr('Partycje: EFI #{0}, system #{1}\n', rows[0].number, rows[1].number))
      }
    },
    {
      label: tr('Kopiowanie systemu z ISO'),
      run: async (out) => {
        await ensureDiskTools(out)
        out(tr('Podłączam dysk do WSL…\n'))
        const m = await run('wsl.exe', ['--mount', physical(o.disk), '--bare'], out)
        if (m.code !== 0) throw new Error(tr('wsl --mount nie powiódł się. Zamknij programy, które używają tego dysku.'))
        mounted = true
        let total = info?.sizeKb ?? 0
        let buf = ''
        const args = [o.iso, parts!.esp.guid, parts!.root.guid, kernel, o.user, o.hostname, o.locale, o.timezone, o.keymap, bootId(name), debs, ...specs(layout!)]
        const r = await run(
          'wsl.exe',
          wslRoot(HELPER, DISK_INSTALL, args),
          (s) => {
            buf += s
            const lines = buf.split('\n')
            buf = lines.pop() ?? ''
            for (const l of lines) {
              const t = l.match(/@@TOTAL (\d+)/)
              const p = l.match(/@@P (?:[a-z]: )?(\d+)/)
              const e = l.match(/@@EFI (\S+)/)
              if (t) total = Number(t[1]) || total
              else if (p) send('job:progress', Math.round(Number(p[1]) / 1024), total)
              else if (e) efiFile = e[1]
              else out(l + '\n')
            }
          },
          o.password + '\n'
        )
        if (r.code !== 0) throw new Error(tr('Instalacja systemu na dysku nie powiodła się (szczegóły w dzienniku).'))
        send('job:progress', total, total)
      }
    },
    {
      label: tr('Wpis w menu startowym'),
      run: async (out) => {
        await exec('wsl.exe', ['--unmount', physical(o.disk)], out)
        mounted = false
        if (!efiFile) throw new Error(tr('Nie wiem, który plik EFI uruchomić.'))
        const esp = parts!.esp
        const opt = loadOption(name, { number: esp.number, startLba: esp.offset / esp.sector, sizeLba: esp.size / esp.sector, guid: esp.guid }, efiFile)
        const res = await ps(`$hex = '${opt.toString('hex')}'\n${EFI_PS}`)
        const b = res.match(/@@BOOT ([0-9A-F]{4})/)
        if (!b) throw new Error(tr('Nie udało się dodać wpisu do menu startowego.'))
        out(tr('Dodano wpis Boot{0} „{1}” na końcu kolejności startu. Windows zostaje domyślny.\n', b[1], name))
      }
    }
  ]

  send = taskSender(
    sender,
    id,
    {
      kind: 'disk-install',
      title: tr('Instalacja na dysk {0}', o.disk),
      bytesStep: [2, 25, 92],
      unit: 1024,
      risky: true,
      cancel: async () => {
        // Zmiany partycji i wpis EFI (PowerShell) koncza sie same; przerywamy odczyt ISO i kopiowanie.
        if (current === 0 || current === 2) {
          ctl.child?.kill()
          await exec('wsl.exe', ['--terminate', HELPER])
        }
      }
    },
    steps.map((s) => s.label)
  )

  ;(async () => {
    for (let i = 0; i < steps.length; i++) {
      current = i
      out(`\n>>> [${i + 1}/${steps.length}] ${steps[i].label}\n`)
      send('job:step', i, 'running')
      try {
        if (isCancelled(id)) throw new Error(tr('Anulowano.'))
        await steps[i].run(out)
        if (isCancelled(id)) throw new Error(tr('Anulowano.'))
        send('job:step', i, 'ok')
      } catch (e) {
        const msg = isCancelled(id) ? tr('Anulowano. Dysk może mieć niedokończoną instalację – wyczyść go w zakładce Partycje albo zainstaluj ponownie.') : e instanceof Error ? e.message : String(e)
        log('disk-install', id, 'step', i, msg)
        out(`!!! ${msg}\n`)
        send('job:step', i, 'error')
        for (let j = i + 1; j < steps.length; j++) send('job:step', j, 'skipped')
        if (mounted) await exec('wsl.exe', ['--unmount', physical(o.disk)])
        send('job:done', { ok: false, error: msg })
        return
      }
    }
    out(tr('\nGotowe. Uruchom komputer ponownie i wybierz „{0}” w menu startowym (zwykle F12, F11 albo F8).\n', name))
    send('job:done', { ok: true })
  })()
  return id
}

interface PartInfo {
  number: number
  offset: bigint
  size: bigint
  guid: string
  sector: bigint
}
