import { execFile } from 'node:child_process'
import os from 'node:os'
import type { DiskLayout, DiskPartition, PhysicalDisk, SystemInfo } from '../shared/types'
import { withGaps } from '../shared/partplan'
import { NATIVE_PS, SNIFF_PS } from './disknative'
import { tr } from './i18n'

function run(file: string, args: string[], timeoutMs = 15000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      // WSL_UTF8=1 sprawia, ze wsl.exe zwraca UTF-8 zamiast UTF-16.
      { timeout: timeoutMs, windowsHide: true, env: { ...process.env, WSL_UTF8: '1' }, maxBuffer: 10 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : 1) : 0
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      }
    )
  })
}

export function powershell(command: string, timeoutMs = 30000) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], timeoutMs)
}

export async function getSystemInfo(): Promise<SystemInfo> {
  const isWindows = process.platform === 'win32'
  const build = isWindows ? Number(os.release().split('.')[2]) || null : null
  const windowsName = !isWindows ? os.type() : build && build >= 22000 ? 'Windows 11' : 'Windows 10'

  if (!isWindows) {
    return { platform: process.platform, windowsBuild: null, windowsName, isAdmin: false, wsl: { installed: false, version: null, supportsMount: false } }
  }

  // "net session" konczy sie sukcesem tylko z uprawnieniami administratora.
  const [admin, wsl] = await Promise.all([run('net.exe', ['session']), run('wsl.exe', ['--version'])])

  let version: string | null = null
  if (wsl.code === 0) {
    const match = wsl.stdout.replace(/\0/g, '').match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)
    version = match ? match[1] : null
  }

  return {
    platform: process.platform,
    windowsBuild: build,
    windowsName,
    isAdmin: admin.code === 0,
    // "wsl --version" istnieje tylko w WSL ze Sklepu Microsoft, ktory obsluguje "wsl --mount".
    wsl: { installed: wsl.code === 0, version, supportsMount: wsl.code === 0 && version !== null }
  }
}

export async function listDisks(): Promise<{ ok: true; disks: PhysicalDisk[] } | { ok: false; error: string }> {
  if (process.platform !== 'win32') return { ok: false, error: tr('Lista dysków jest dostępna tylko w systemie Windows.') }
  const res = await powershell(
    'Get-Disk | Select-Object Number,FriendlyName,Size,PartitionStyle,BusType,IsSystem,IsBoot,IsOffline | ConvertTo-Json -Compress'
  )
  if (res.code !== 0) return { ok: false, error: res.stderr.trim() || tr('Nie udało się odczytać listy dysków.') }
  try {
    const raw = JSON.parse(res.stdout || '[]')
    const items = Array.isArray(raw) ? raw : [raw]
    const disks: PhysicalDisk[] = items.map((d: Record<string, unknown>) => ({
      number: Number(d.Number),
      name: String(d.FriendlyName ?? tr('Dysk')),
      sizeBytes: Number(d.Size ?? 0),
      partitionStyle: String(d.PartitionStyle ?? ''),
      busType: String(d.BusType ?? ''),
      isSystem: Boolean(d.IsSystem),
      isBoot: Boolean(d.IsBoot),
      isOffline: Boolean(d.IsOffline)
    }))
    return { ok: true, disks: disks.sort((a, b) => a.number - b.number) }
  } catch {
    return { ok: false, error: tr('Nieprawidłowa odpowiedź z PowerShell.') }
  }
}

// ---------- Partycje (odczyt) ----------

const GPT_KIND: Record<string, string> = {
  'c12a7328-f81f-11d2-ba4b-00a0c93ec93b': 'efi',
  'e3c9e316-0b5c-4db8-817d-f92df00215ae': 'msr',
  'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7': 'basic',
  'de94bba4-06d1-4d40-a16a-bfd50179d6ac': 'recovery',
  '0fc63daf-8483-4772-8e79-3d69d8477de4': 'linux',
  '0657fd6d-a4ab-43c4-84e5-0933c84b4f4f': 'swap'
}
const MBR_KIND: Record<number, string> = { 7: 'basic', 6: 'basic', 11: 'basic', 12: 'basic', 14: 'basic', 131: 'linux', 130: 'swap', 239: 'efi', 39: 'recovery' }
/** Typy partycji zarzadzane przez Windows calymi dyskami: LDM (dyski dynamiczne) i Storage Spaces. */
const MANAGED_GPT = ['5808c8aa-7e8f-42e0-85d2-e1e90434cfb3', 'af9b60a0-1431-4f62-bc68-3311714a69ad', 'e75caf8f-f680-4cee-afa3-b001e56efc2d']

export interface RawPartition {
  Disk: number
  Number: number
  Offset: number
  Size: number
  GptType?: string | null
  MbrType?: number | null
  Letter?: string | null
  IsSystem?: boolean
  IsBoot?: boolean
  IsHidden?: boolean
  Fs?: string | null
  Label?: string | null
  Free?: number | null
  Guid?: string | null
  /** ProtectionStatus i ConversionStatus z BitLockera. */
  Bl?: number | null
  Conv?: number | null
}

export function partitionKind(p: Pick<RawPartition, 'GptType' | 'MbrType'>): string {
  if (p.GptType) return GPT_KIND[p.GptType.replace(/[{}]/g, '').toLowerCase()] ?? 'unknown'
  if (typeof p.MbrType === 'number') return MBR_KIND[p.MbrType] ?? 'unknown'
  return 'unknown'
}

/** Uklada partycje dysku po kolei i wstawia wolne miejsce miedzy nimi oraz na koncu. */
export function buildLayout(disk: PhysicalDisk, raw: RawPartition[], pageLetters: string[] = []): DiskLayout {
  const own = raw.filter((p) => p.Disk === disk.number)
  const bare = (g?: string | null) => (g ?? '').replace(/[{}]/g, '').toLowerCase()
  const parts = own.map((p): DiskPartition => {
    const letter = typeof p.Letter === 'string' && /^[A-Z]$/i.test(p.Letter) ? p.Letter.toUpperCase() : null
    const encryption = p.Conv && p.Conv >= 2 ? 'busy' : p.Bl === 2 ? 'locked' : p.Bl === 1 || p.Conv === 1 ? 'on' : null
    return {
      number: p.Number,
      offsetBytes: p.Offset,
      sizeBytes: p.Size,
      kind: partitionKind(p),
      driveLetter: letter,
      fileSystem: p.Fs && p.Fs !== 'Unknown' ? p.Fs : null,
      label: p.Label || null,
      freeBytes: typeof p.Free === 'number' && p.Fs && p.Fs !== 'Unknown' ? p.Free : null,
      isSystem: Boolean(p.IsSystem),
      isBoot: Boolean(p.IsBoot),
      isHidden: Boolean(p.IsHidden),
      guid: p.Guid || null,
      gptType: p.GptType ? p.GptType.toLowerCase() : null,
      mbrType: typeof p.MbrType === 'number' && !p.GptType ? p.MbrType : null,
      encryption,
      hasPageFile: letter !== null && pageLetters.includes(letter),
      isExtended: !p.GptType && [5, 15].includes(p.MbrType ?? 0)
    }
  })
  const managed = disk.managed || own.some((p) => MANAGED_GPT.includes(bare(p.GptType)) || (!p.GptType && p.MbrType === 0x42))
  return { disk: { ...disk, managed }, partitions: withGaps(parts, disk.sizeBytes) }
}

function toDisk(d: Record<string, unknown>): PhysicalDisk {
  return {
    number: Number(d.Number),
    name: String(d.FriendlyName ?? tr('Dysk')),
    sizeBytes: Number(d.Size ?? 0),
    partitionStyle: String(d.PartitionStyle ?? ''),
    busType: String(d.BusType ?? ''),
    isSystem: Boolean(d.IsSystem),
    isBoot: Boolean(d.IsBoot),
    isOffline: Boolean(d.IsOffline),
    isReadOnly: Boolean(d.IsReadOnly),
    uniqueId: String(d.UniqueId ?? ''),
    healthy: !/^(Unhealthy|2)$/i.test(String(d.HealthStatus ?? '')),
    managed: /^(Storage Spaces|Spaces|16)$/i.test(String(d.BusType ?? ''))
  }
}

const PARTITIONS_PS = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $ProgressPreference = "SilentlyContinue"',
  '$disks = @(Get-Disk | Select-Object Number,FriendlyName,Size,PartitionStyle,BusType,IsSystem,IsBoot,IsOffline,IsReadOnly,UniqueId,HealthStatus)',
  // BitLocker: klasa WMI jest tez w Windows Home; bez uprawnien albo bez niej lista jest pusta.
  '$bl = @{}; try { Get-CimInstance -Namespace root/CIMV2/Security/MicrosoftVolumeEncryption -ClassName Win32_EncryptableVolume -ErrorAction Stop | ForEach-Object { $bl[$_.DeviceID] = $_ } } catch {}',
  '$parts = @(Get-Partition -ErrorAction SilentlyContinue | ForEach-Object {',
  '  $v = $null; try { $v = $_ | Get-Volume -ErrorAction Stop } catch {}',
  '  $b = $null; if ($v -and $v.Path) { $b = $bl[$v.Path] }',
  '  [pscustomobject]@{ Disk = $_.DiskNumber; Number = $_.PartitionNumber; Offset = $_.Offset; Size = $_.Size; Guid = $_.Guid;',
  '    GptType = $_.GptType; MbrType = $_.MbrType; Letter = [string]$_.DriveLetter; IsSystem = $_.IsSystem; IsBoot = $_.IsBoot; IsHidden = $_.IsHidden;',
  '    Bl = $(if ($b) { $b.ProtectionStatus } else { $null }); Conv = $(if ($b) { $b.ConversionStatus } else { $null });',
  '    Fs = $(if ($v) { $v.FileSystemType.ToString() } else { $null }); Label = $(if ($v) { $v.FileSystemLabel } else { $null }); Free = $(if ($v) { $v.SizeRemaining } else { $null }) }',
  '})',
  '$odd = @($parts | Where-Object { (-not $_.Fs -or $_.Fs -eq "Unknown") -and $_.Bl -eq $null -and $_.Size -gt 1MB })',
  'if ($odd.Count) {',
  NATIVE_PS,
  SNIFF_PS,
  '  foreach ($o in $odd) { $x = Get-OmxFs $o.Disk $o.Offset; if ($x) { $o.Fs = $x.fs; $o.Label = $x.label; $o.Free = $x.free } }',
  '}',
  '$page = @(Get-CimInstance Win32_PageFileUsage -ErrorAction SilentlyContinue | ForEach-Object { $_.Name.Substring(0,1) })',
  '$used = @([IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name.Substring(0,1) })',
  '@{ disks = $disks; parts = $parts; page = $page; used = $used } | ConvertTo-Json -Depth 4 -Compress'
].join('\n')

const list = <T>(x: T | T[] | null | undefined): T[] => (Array.isArray(x) ? x : x === null || x === undefined ? [] : [x])

/** Prawdziwy stan dyskow. Rzuca blad, gdy nie da sie go odczytac. */
export async function readLayouts(): Promise<{ layouts: DiskLayout[]; usedLetters: string[] }> {
  if (process.platform !== 'win32') throw new Error(tr('Lista dysków jest dostępna tylko w systemie Windows.'))
  const res = await powershell(PARTITIONS_PS, 90000)
  if (res.code !== 0) throw new Error(res.stderr.trim() || tr('Nie udało się odczytać partycji.'))
  let raw: { disks?: Record<string, unknown>[]; parts?: RawPartition[]; page?: string[]; used?: string[] }
  try {
    raw = JSON.parse(res.stdout.replace(/^\uFEFF/, '') || '{}')
  } catch {
    throw new Error(tr('Nieprawidłowa odpowiedź z PowerShell.'))
  }
  const disks = list(raw.disks).map(toDisk).sort((a, b) => a.number - b.number)
  const page = list(raw.page).map((x) => String(x).toUpperCase())
  return { layouts: disks.map((d) => buildLayout(d, list(raw.parts), page)), usedLetters: list(raw.used).map((x) => String(x).toUpperCase()) }
}
