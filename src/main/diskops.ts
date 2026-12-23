import { powerSaveBlocker, type WebContents } from 'electron'
import type { DiskInstallOptions, PartitionFs } from '../shared/types'
import { GPT_TYPE } from '../shared/partplan'
import { powershell } from './system'
import { exec, wslRoot, HELPER, ensureHelper, detect, specs } from './isoinstall'
import { DISK_INSTALL, FORMAT_PART } from './disk-scripts'
import { NATIVE_PS } from './disknative'
import { EFI_PS, loadOption } from './efi'
import { findKernel, findBootPackages } from './isofs'
import { nextJobId } from './gui'
import { isCancelled, taskSender } from './tasks'
import type { ChildProcess } from 'node:child_process'
import { log } from './log'
import { tr } from './i18n'

/**
 * Instalacja na dysk fizyczny i wspolne narzedzia. Instalacja czysci caly dysk, wiec dysk z Windowsem
 * (systemowy albo rozruchowy) jest zawsze odrzucany; sprawdzamy to w PowerShell tuz przed zmiana.
 * Zmiany pojedynczych partycji (takze na dysku z Windowsem) sa w partitions.ts.
 */

type Out = (s: string) => void

export const UTF8 = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue";'

/** Fragment PowerShell, ktory przerywa, jesli dysk jest dyskiem Windows. */
export function guard(disk: number) {
  return `${UTF8}
$d = Get-Disk -Number ${disk}
if ($d.IsSystem -or $d.IsBoot) { throw 'Ten dysk zawiera Windows. OMNITUX go nie zmienia.' }
$win = (Get-Partition -DriveLetter $env:SystemDrive[0] -ErrorAction SilentlyContinue).DiskNumber
if ($win -eq ${disk}) { throw 'Ten dysk zawiera Windows. OMNITUX go nie zmienia.' }
`
}

export function intArg(n: unknown, name: string, min = 0) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min) throw new Error(tr('Nieprawidłowy parametr: {0}', name))
  return n
}

let diskBusy = false
/** Tylko jedna operacja na dyskach naraz (partycje i instalacja na dysk). Zwraca funkcje zwalniajaca. */
export function takeDisks(): () => void {
  if (diskBusy) throw new Error(tr('Trwa już inna operacja na dyskach. Poczekaj, aż się skończy.'))
  diskBusy = true
  // W trakcie zmian komputer nie moze zasnac.
  const id = powerSaveBlocker.start('prevent-app-suspension')
  return () => {
    diskBusy = false
    powerSaveBlocker.stop(id)
  }
}

/** timeoutMs = 0: bez limitu (zapis na dysk nie moze zostac przerwany w polowie). */
export async function ps(script: string, timeoutMs = 120000) {
  const r = await powershell(script, timeoutMs)
  const err = r.stderr.replace(/\r/g, '').trim()
  if (r.code !== 0) {
    // Pierwsza sensowna linia bledu PowerShell, bez sciezek skryptu.
    const msg = err.split('\n').find((l) => l.trim() && !/^\s*(At line|\+|CategoryInfo|FullyQualifiedErrorId)/.test(l)) ?? err
    throw new Error(msg.trim() || tr('Polecenie PowerShell nie powiodło się.'))
  }
  return r.stdout
}

export const physical = (disk: number) => `\\\\.\\PHYSICALDRIVE${disk}`

const MOUNT_FAILED = () => tr('wsl --mount nie powiódł się. Zamknij programy, które używają tego dysku.')

/** Polecenie wsl.exe z limitem czasu, zeby zawieszone WSL nie zablokowalo aplikacji. */
async function wslTimed(args: string[], out: Out) {
  const ctl: { child: ChildProcess | null } = { child: null }
  const t = setTimeout(() => ctl.child?.kill(), 120000)
  try {
    return await exec('wsl.exe', args, out, undefined, ctl)
  } finally {
    clearTimeout(t)
  }
}

class WslBusyError extends Error {}

/**
 * Dzialajace WSL montuje wszystkie litery Windows (/mnt/d…) i trzyma je otwarte, wiec blokuje partycje.
 * Jesli dziala tylko nasz pomocnik, wylaczamy WSL i probujemy jeszcze raz. Dystrybucji uzytkownika nie ruszamy.
 */
export async function withoutWsl<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (e) {
    if (!String(e).includes('OMX:busy')) throw e
    const r = await wslTimed(['--list', '--running', '--quiet'], () => {})
    const names = r.code === 0 ? r.text.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && x !== HELPER) : []
    if (names.length) throw new WslBusyError(tr('Na partycji są otwarte pliki. Trzyma je pewnie działające WSL ({0}). Zatrzymaj te dystrybucje i zamknij programy, które korzystają z partycji, potem spróbuj ponownie.', names.join(', ')))
    await wslTimed(['--shutdown'], () => {})
    return await work()
  }
}

/**
 * Podlacza caly dysk do WSL. Windows musi go najpierw oddac (tryb offline), inaczej wsl --mount konczy sie
 * bledem ERROR_DRIVE_LOCKED. Tryb offline odcina otwarte pliki, dlatego wczesniej sprawdzamy, czy ich nie ma.
 */
export async function mountBare(disk: number, out: Out) {
  try {
    await withoutWsl(() => ps(`${guard(disk)}
${NATIVE_PS}
foreach ($p in @(Get-Partition -DiskNumber ${disk} -ErrorAction SilentlyContinue)) {
  $v = $null; try { $v = $p | Get-Volume -ErrorAction Stop } catch {}
  if (-not $v -or -not $v.Path -or $v.FileSystemType -eq 'Unknown') { continue }
  $ok = $false; for ($i = 0; $i -lt 6 -and -not $ok; $i++) { $ok = [OmxDisk]::CanLock($v.Path); if (-not $ok) { Start-Sleep -Milliseconds 700 } }
  if (-not $ok) { throw 'OMX:busy' }
}
if ($d.BusType -ne 'USB') { Set-Disk -Number ${disk} -IsOffline $true } else { try { Set-Disk -Number ${disk} -IsOffline $true } catch {} }`))
  } catch (e) {
    log('disk', 'offline', disk, String(e))
    await setOnline(disk)
    if (e instanceof WslBusyError) throw e
    throw new Error(String(e).includes('OMX:busy') ? tr('Na partycji są otwarte pliki. Zamknij programy i okna, które z niej korzystają, i spróbuj ponownie.') : MOUNT_FAILED())
  }
  out(tr('Podłączam dysk do WSL…\n'))
  const m = await wslTimed(['--mount', physical(disk), '--bare'], out)
  if (m.code !== 0) {
    await unmountBare(disk, () => {})
    throw new Error(MOUNT_FAILED())
  }
}

/** Oddaje dysk Windowsowi i wlacza go z powrotem. */
export async function unmountBare(disk: number, out: Out) {
  await wslTimed(['--unmount', physical(disk)], out)
  await setOnline(disk)
}

export async function setOnline(disk: number): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    try {
      await ps(`${UTF8}
if ((Get-Disk -Number ${disk}).IsOffline) { Set-Disk -Number ${disk} -IsOffline $false }
Update-Disk -Number ${disk} -ErrorAction SilentlyContinue`)
      return true
    } catch (e) {
      log('disk', 'online', disk, String(e))
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
  return false
}

/** Formatowanie partycji systemem Linuxa: dysk podlaczony do WSL na chwile (wsl --mount --bare). */
export async function formatLinux(disk: number, partGuid: string, fs: PartitionFs, label: string, out: Out) {
  if (!/^\{?[0-9a-f-]{36}\}?$/i.test(partGuid)) throw new Error(tr('Formatowanie systemem Linuxa działa tylko na dyskach GPT.'))
  await ensureHelper(out)
  await ensureDiskTools(out)
  await mountBare(disk, out)
  try {
    const r = await exec('wsl.exe', wslRoot(HELPER, FORMAT_PART, [partGuid, fs, label]), out)
    if (r.code !== 0) throw new Error(tr('Formatowanie nie powiodło się (szczegóły w dzienniku).'))
  } finally {
    await unmountBare(disk, out)
  }
}

/** Narzedzia do systemow plikow w pomocniku. */
export async function ensureDiskTools(out: Out) {
  const ok = await exec('wsl.exe', wslRoot(HELPER, 'command -v mkfs.ext4 && command -v mkfs.vfat && command -v mkfs.btrfs && command -v mkfs.xfs && command -v lsblk && command -v blkid && command -v sfdisk && command -v partx && command -v resize2fs && command -v dumpe2fs'))
  if (ok.code === 0) return
  out(tr('Instaluję narzędzia do dysków w pomocniku (e2fsprogs, dosfstools, btrfs-progs, xfsprogs)…\n'))
  const r = await exec('wsl.exe', wslRoot(HELPER, 'apk update >/dev/null && apk add --no-cache e2fsprogs dosfstools btrfs-progs xfsprogs e2fsprogs-extra util-linux lsblk blkid sfdisk partx'), out)
  if (r.code !== 0) throw new Error(tr('Nie udało się doinstalować narzędzi w pomocniku (potrzebny internet w WSL).'))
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
  const release = takeDisks()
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
$e = New-Partition -DiskNumber ${o.disk} -Size 512MB -GptType '${GPT_TYPE.efi}'
$r = New-Partition -DiskNumber ${o.disk} -UseMaximumSize -GptType '${GPT_TYPE.linux}'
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
        await mountBare(o.disk, out)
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
        await unmountBare(o.disk, out)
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
        if (mounted) await unmountBare(o.disk, () => {})
        send('job:done', { ok: false, error: msg })
        return
      }
    }
    out(tr('\nGotowe. Uruchom komputer ponownie i wybierz „{0}” w menu startowym (zwykle F12, F11 albo F8).\n', name))
    send('job:done', { ok: true })
  })().finally(release)
  return id
}

interface PartInfo {
  number: number
  offset: bigint
  size: bigint
  guid: string
  sector: bigint
}
