import { execFile } from 'node:child_process'
import os from 'node:os'
import type { DiskLayout, DiskPartition, PhysicalDisk, SystemInfo } from '../shared/types'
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

// ---------- Partycje (tylko odczyt) ----------

const GPT_KIND: Record<string, string> = {
  'c12a7328-f81f-11d2-ba4b-00a0c93ec93b': 'efi',
  'e3c9e316-0b5c-4db8-817d-f92df00215ae': 'msr',
  'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7': 'basic',
  'de94bba4-06d1-4d40-a16a-bfd50179d6ac': 'recovery',
  '0fc63daf-8483-4772-8e79-3d69d8477de4': 'linux',
  '0657fd6d-a4ab-43c4-84e5-0933c84b4f4f': 'swap'
}
const MBR_KIND: Record<number, string> = { 7: 'basic', 6: 'basic', 11: 'basic', 12: 'basic', 14: 'basic', 131: 'linux', 130: 'swap', 239: 'efi', 39: 'recovery' }
/** Mniejsze przerwy (wyrownanie, kopia tablicy GPT) nie sa pokazywane jako wolne miejsce. */
const MIN_GAP = 32 * 1024 * 1024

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
}

export function partitionKind(p: Pick<RawPartition, 'GptType' | 'MbrType'>): string {
  if (p.GptType) return GPT_KIND[p.GptType.replace(/[{}]/g, '').toLowerCase()] ?? 'unknown'
  if (typeof p.MbrType === 'number') return MBR_KIND[p.MbrType] ?? 'unknown'
  return 'unknown'
}

/** Uklada partycje dysku po kolei i wstawia wolne miejsce miedzy nimi oraz na koncu. */
export function buildLayout(disk: PhysicalDisk, raw: RawPartition[]): DiskLayout {
  const own = raw.filter((p) => p.Disk === disk.number).sort((a, b) => a.Offset - b.Offset)
  const out: DiskPartition[] = []
  const free = (offsetBytes: number, sizeBytes: number): DiskPartition => ({ number: 0, offsetBytes, sizeBytes, kind: 'free', driveLetter: null, fileSystem: null, label: null, freeBytes: null, isSystem: false, isBoot: false, isHidden: false })
  let cursor = 1024 * 1024
  for (const p of own) {
    if (p.Offset - cursor >= MIN_GAP) out.push(free(cursor, p.Offset - cursor))
    const letter = typeof p.Letter === 'string' && /^[A-Z]$/i.test(p.Letter) ? p.Letter.toUpperCase() : null
    const fs = p.Fs && p.Fs !== 'Unknown' ? p.Fs : null
    out.push({
      number: p.Number,
      offsetBytes: p.Offset,
      sizeBytes: p.Size,
      kind: partitionKind(p),
      driveLetter: letter,
      fileSystem: fs,
      label: p.Label || null,
      freeBytes: typeof p.Free === 'number' ? p.Free : null,
      isSystem: Boolean(p.IsSystem),
      isBoot: Boolean(p.IsBoot),
      isHidden: Boolean(p.IsHidden)
    })
    cursor = Math.max(cursor, p.Offset + p.Size)
  }
  if (disk.sizeBytes - cursor >= MIN_GAP) out.push(free(cursor, disk.sizeBytes - cursor))
  return { disk, partitions: out }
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
    isOffline: Boolean(d.IsOffline)
  }
}

const PARTITIONS_PS = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$disks = @(Get-Disk | Select-Object Number,FriendlyName,Size,PartitionStyle,BusType,IsSystem,IsBoot,IsOffline)',
  '$parts = @(Get-Partition -ErrorAction SilentlyContinue | ForEach-Object {',
  '  $v = $null; try { $v = $_ | Get-Volume -ErrorAction Stop } catch {}',
  '  [pscustomobject]@{ Disk = $_.DiskNumber; Number = $_.PartitionNumber; Offset = $_.Offset; Size = $_.Size;',
  '    GptType = $_.GptType; MbrType = $_.MbrType; Letter = [string]$_.DriveLetter; IsSystem = $_.IsSystem; IsBoot = $_.IsBoot; IsHidden = $_.IsHidden;',
  '    Fs = $(if ($v) { $v.FileSystemType.ToString() } else { $null }); Label = $(if ($v) { $v.FileSystemLabel } else { $null }); Free = $(if ($v) { $v.SizeRemaining } else { $null }) }',
  '})',
  '@{ disks = $disks; parts = $parts } | ConvertTo-Json -Depth 4 -Compress'
].join('\n')

export async function listPartitions(): Promise<{ ok: true; layouts: DiskLayout[] } | { ok: false; error: string }> {
  if (process.platform !== 'win32') return { ok: false, error: tr('Lista dysków jest dostępna tylko w systemie Windows.') }
  const res = await powershell(PARTITIONS_PS)
  if (res.code !== 0) return { ok: false, error: res.stderr.trim() || tr('Nie udało się odczytać partycji.') }
  try {
    const raw = JSON.parse(res.stdout.replace(/^﻿/, '') || '{}')
    const disks = (Array.isArray(raw.disks) ? raw.disks : raw.disks ? [raw.disks] : []).map(toDisk).sort((a: PhysicalDisk, b: PhysicalDisk) => a.number - b.number)
    const parts: RawPartition[] = Array.isArray(raw.parts) ? raw.parts : raw.parts ? [raw.parts] : []
    return { ok: true, layouts: disks.map((d: PhysicalDisk) => buildLayout(d, parts)) }
  } catch {
    return { ok: false, error: tr('Nieprawidłowa odpowiedź z PowerShell.') }
  }
}
