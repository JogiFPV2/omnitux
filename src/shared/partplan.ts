import type { DiskLayout, DiskPartition, PartitionFs } from './types'

/**
 * Plan zmian na partycjach jednego dysku. Te same, czyste funkcje licza podglad w oknie i sprawdzaja plan
 * w procesie glownym tuz przed zapisem, wiec to, co widac w podgladzie, jest dokladnie tym, co sie wykona.
 *
 * Partycje wskazujemy po ich poczatku na dysku (offset): numery i litery moga sie zmienic, poczatek nie,
 * bo aplikacja nigdy nie przesuwa partycji.
 */

export const MiB = 1024 * 1024
export const GiB = 1024 * MiB
/** Mniejsze przerwy (wyrownanie, kopia tablicy GPT) nie sa pokazywane jako wolne miejsce. */
export const MIN_GAP = 32 * MiB
export const MIN_PART = 16 * MiB
const MBR_LIMIT = 2 ** 32 * 512

export const GPT_TYPE = {
  efi: '{c12a7328-f81f-11d2-ba4b-00a0c93ec93b}',
  basic: '{ebd0a0a2-b9e5-4433-87c0-68b6b72699c7}',
  linux: '{0fc63daf-8483-4772-8e79-3d69d8477de4}',
  swap: '{0657fd6d-a4ab-43c4-84e5-0933c84b4f4f}'
}

export type PartOp =
  | { type: 'clear' }
  /** letter: null = bez litery, '' = pierwsza wolna. */
  | { type: 'create'; offset: number; size: number; fs: PartitionFs; label: string; letter: string | null }
  | { type: 'delete'; offset: number }
  | { type: 'format'; offset: number; fs: PartitionFs; label: string }
  | { type: 'resize'; offset: number; size: number }
  | { type: 'label'; offset: number; label: string }
  | { type: 'letter'; offset: number; letter: string | null }
  | { type: 'restore'; part: LostPartition }

/** Usunieta partycja, ktora mozna odtworzyc z kopii tablicy partycji. */
export interface LostPartition {
  offset: number
  size: number
  gptType: string | null
  mbrType: number | null
  guid: string | null
  kind: string
  fs: string | null
  label: string | null
  /** Kiedy zapisano kopie (ms). */
  savedAt: number
}

export interface DiskPlan {
  disk: number
  /** Odcisk dysku z chwili, gdy powstal plan. Inny stan dysku = plan odrzucony. */
  base: string
  ops: PartOp[]
  /** Numer dysku wpisany przez uzytkownika; wymagany, gdy plan usuwa dane. */
  confirm: string
}

/** Blad planu: polski tekst (klucz tlumaczenia) i parametry. */
export class PlanError extends Error {
  constructor(
    readonly key: string,
    readonly args: unknown[] = []
  ) {
    super(args.length ? key.replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)])) : key)
  }
}

export const WINDOWS_FS: Partial<Record<PartitionFs, string>> = { ntfs: 'NTFS', exfat: 'exFAT', fat32: 'FAT32' }
export const LINUX_FS: PartitionFs[] = ['ext4', 'btrfs', 'xfs', 'swap']
export const isLinuxFs = (fs: PartitionFs) => LINUX_FS.includes(fs)
const LABEL_RE = /^[\p{L}\p{N} ._-]*$/u
const LABEL_MAX: Record<PartitionFs, number> = { ntfs: 32, exfat: 11, fat32: 11, ext4: 16, btrfs: 32, xfs: 12, swap: 15, none: 0 }

export const labelMax = (fs: PartitionFs) => LABEL_MAX[fs] ?? 0
export const labelValid = (label: string, fs: PartitionFs) => label.length <= labelMax(fs) && LABEL_RE.test(label)

export const alignUp = (n: number) => Math.ceil(n / MiB) * MiB
export const alignDown = (n: number) => Math.floor(n / MiB) * MiB

export const isWindowsDisk = (l: DiskLayout) => l.disk.isSystem || l.disk.isBoot

/** Odcisk: tozsamosc dysku i wszystko, po czym uzytkownik rozpoznaje partycje. */
export function fingerprint(l: DiskLayout): string {
  const d = l.disk
  return [d.number, d.uniqueId, d.sizeBytes, d.partitionStyle, ...l.partitions.filter((p) => p.kind !== 'free').map((p) => `${p.offsetBytes}+${p.sizeBytes}:${p.guid ?? ''}:${p.gptType ?? p.mbrType ?? ''}:${p.fileSystem ?? ''}:${p.driveLetter ?? ''}:${p.label ?? ''}`)].join('|')
}

const freePart = (offsetBytes: number, sizeBytes: number): DiskPartition => ({
  number: 0, offsetBytes, sizeBytes, kind: 'free', driveLetter: null, fileSystem: null, label: null, freeBytes: null, isSystem: false, isBoot: false, isHidden: false
})

/** Uklada partycje po kolei i wstawia wolne miejsce miedzy nimi oraz na koncu. */
export function withGaps(parts: DiskPartition[], diskSize: number): DiskPartition[] {
  const out: DiskPartition[] = []
  let cursor = MiB
  for (const p of parts.filter((x) => x.kind !== 'free').sort((a, b) => a.offsetBytes - b.offsetBytes)) {
    if (p.offsetBytes - cursor >= MIN_GAP) out.push(freePart(cursor, p.offsetBytes - cursor))
    out.push(p)
    cursor = Math.max(cursor, p.offsetBytes + p.sizeBytes)
  }
  if (diskSize - cursor >= MIN_GAP) out.push(freePart(cursor, diskSize - cursor))
  return out
}

/** Miejsce, ktore naprawde mozna zajac: wyrownane do 1 MiB, z zapasem na kopie tablicy GPT na koncu dysku. */
export function usable(l: DiskLayout, free: DiskPartition): { offset: number; size: number } {
  const offset = alignUp(free.offsetBytes)
  const end = Math.min(alignDown(free.offsetBytes + free.sizeBytes), alignDown(l.disk.sizeBytes) - MiB)
  return { offset, size: Math.max(0, end - offset) }
}

/** Najwiekszy rozmiar, do jakiego partycja moze urosnac: wolne miejsce musi byc zaraz za nia. */
export function growLimit(l: DiskLayout, p: DiskPartition): number {
  const i = l.partitions.indexOf(p)
  const next = l.partitions[i + 1]
  if (!next || next.kind !== 'free') return p.sizeBytes
  const u = usable(l, next)
  return Math.max(p.sizeBytes, u.offset + u.size - p.offsetBytes)
}

const LINUX_READABLE = ['ext4', 'ext3', 'ext2']
export const isExt = (p: DiskPartition) => LINUX_READABLE.includes((p.fileSystem ?? '').toLowerCase())
export const isNtfs = (p: DiskPartition) => (p.fileSystem ?? '').toUpperCase() === 'NTFS'

/** Powod, dla ktorego calego dysku nie wolno zmieniac (null = mozna). */
export function diskBlock(l: DiskLayout): PlanError | null {
  const d = l.disk
  if (d.managed) return new PlanError('Dysk dynamiczny albo pula magazynu. Tu tylko podgląd.')
  if (d.isOffline) return new PlanError('Dysk jest w trybie offline.')
  if (d.isReadOnly) return new PlanError('Dysk jest tylko do odczytu.')
  if (d.healthy === false) return new PlanError('Windows zgłasza problem z tym dyskiem. Najpierw skopiuj z niego dane.')
  return null
}

export type PartAction = 'delete' | 'format' | 'resize' | 'label' | 'letter'

/** Powod, dla ktorego danej operacji nie wolno zrobic na partycji (null = mozna). */
export function partBlock(l: DiskLayout, p: DiskPartition, a: PartAction): PlanError | null {
  const whole = diskBlock(l)
  if (whole) return whole
  const extended = l.partitions.some((x) => x.isExtended)
  if (p.isBoot && (a === 'delete' || a === 'format' || a === 'letter')) return new PlanError('To partycja z działającym Windowsem.')
  if (p.isSystem && !p.isBoot) return new PlanError('Ta partycja uruchamia komputer.')
  if (isWindowsDisk(l) && ['efi', 'msr', 'recovery', 'unknown'].includes(p.kind)) return new PlanError('Ta partycja jest potrzebna Windowsowi.')
  if (p.hasPageFile && a !== 'resize' && a !== 'label') return new PlanError('Na tej partycji jest plik stronicowania Windows.')
  if (extended && (a === 'delete' || a === 'resize')) return new PlanError('Dysk MBR z partycją rozszerzoną. Rozmiaru nie zmieniam.')
  if (p.isExtended) return new PlanError('Dysk MBR z partycją rozszerzoną. Rozmiaru nie zmieniam.')
  if (p.encryption === 'busy' && a !== 'label') return new PlanError('BitLocker właśnie szyfruje lub odszyfrowuje tę partycję. Poczekaj, aż skończy.')
  if (p.encryption === 'locked' && (a === 'resize' || a === 'label')) return new PlanError('Partycja jest zablokowana przez BitLocker. Najpierw ją odblokuj.')
  if (a === 'resize') {
    if (isNtfs(p)) return null
    if (isExt(p)) {
      if (isWindowsDisk(l)) return new PlanError('Partycji Linuxa na dysku z Windowsem nie da się zmienić bez restartu.')
      return l.disk.partitionStyle === 'GPT' ? null : new PlanError('Partycje Linuxa zmieniam tylko na dyskach GPT.')
    }
    return new PlanError('Rozmiar można zmienić tylko dla NTFS i ext4.')
  }
  if (a === 'label' && !['NTFS', 'EXFAT', 'FAT32'].includes((p.fileSystem ?? '').toUpperCase())) return new PlanError('Ten system plików nie pozwala zmienić etykiety w Windows.')
  if (a === 'letter' && p.kind !== 'basic') return new PlanError('Literę może mieć tylko partycja z danymi Windows.')
  return null
}

/** Systemy plikow, ktore mozna zalozyc na tym dysku. Dysku z Windowsem nie da sie podlaczyc do WSL, wiec tam tylko systemy Windows. */
export function fsChoices(l: DiskLayout, sizeBytes: number): PartitionFs[] {
  const win: PartitionFs[] = ['ntfs', 'exfat', ...(sizeBytes <= 32 * GiB ? (['fat32'] as const) : [])]
  if (isWindowsDisk(l) || l.disk.partitionStyle === 'MBR') return win
  return [...win, 'ext4', 'btrfs', 'xfs', 'swap']
}

function checkFs(l: DiskLayout, fs: PartitionFs, size: number, label: string) {
  if (fs !== 'none' && !fsChoices(l, size).includes(fs)) throw new PlanError('Tego systemu plików nie można tu założyć.')
  if (!labelValid(label, fs)) throw new PlanError('Etykieta: litery, cyfry, spacja, kropka, „-” i „_”, do {0} znaków.', [labelMax(fs)])
}

export const kindForFs = (fs: PartitionFs) => (fs === 'swap' ? 'swap' : isLinuxFs(fs) ? 'linux' : 'basic')
export const gptForFs = (fs: PartitionFs) => (fs === 'swap' ? GPT_TYPE.swap : isLinuxFs(fs) ? GPT_TYPE.linux : GPT_TYPE.basic)

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

/** Miejsce [offset, offset+size) musi w calosci lezec w jednej wolnej przerwie. */
function requireFree(l: DiskLayout, offset: number, size: number) {
  if (!isInt(offset) || !isInt(size)) throw new PlanError('Nieprawidłowy parametr: {0}', ['offset'])
  const ok = l.partitions.some((f) => {
    if (f.kind !== 'free') return false
    const u = usable(l, f)
    return offset >= u.offset && offset + size <= u.offset + u.size
  })
  if (!ok) throw new PlanError('To miejsce na dysku nie jest wolne.')
}

/** Stan dysku po jednej operacji. Rzuca PlanError, gdy operacja jest niedozwolona. Nie zmienia wejscia. */
export function applyOp(l: DiskLayout, op: PartOp): DiskLayout {
  const parts = l.partitions.filter((p) => p.kind !== 'free')
  const done = (next: DiskPartition[], disk = l.disk): DiskLayout => ({ disk, partitions: withGaps(next, disk.sizeBytes) })

  if (op.type === 'clear') {
    if (isWindowsDisk(l)) throw new PlanError('Ten dysk zawiera Windows. OMNITUX go nie wyczyści.')
    if (l.disk.managed || l.disk.healthy === false) throw diskBlock(l)!
    if (parts.some((p) => p.hasPageFile)) throw new PlanError('Na tej partycji jest plik stronicowania Windows.')
    return done([], { ...l.disk, partitionStyle: 'GPT', isOffline: false, isReadOnly: false })
  }

  const whole = diskBlock(l)
  if (whole) throw whole

  if (op.type === 'create' || op.type === 'restore') {
    const offset = op.type === 'create' ? op.offset : op.part.offset
    const size = op.type === 'create' ? op.size : op.part.size
    if (l.disk.partitionStyle !== 'GPT' && l.disk.partitionStyle !== 'MBR') throw new PlanError('Najpierw przygotuj dysk (GPT).')
    if (parts.some((p) => p.isExtended)) throw new PlanError('Dysk MBR z partycją rozszerzoną. Rozmiaru nie zmieniam.')
    if (l.disk.partitionStyle === 'MBR' && parts.length >= 4) throw new PlanError('Dysk MBR może mieć tylko 4 partycje.')
    if (l.disk.partitionStyle === 'MBR' && offset + size > MBR_LIMIT) throw new PlanError('Na dysku MBR partycja musi kończyć się przed 2 TB.')
    requireFree(l, offset, size)
    if (op.type === 'restore') {
      const r = op.part
      return done([...parts, { ...freePart(offset, size), number: -1, kind: r.kind, fileSystem: r.fs, label: r.label, gptType: r.gptType, mbrType: r.mbrType, guid: r.guid, pending: 'restore' }])
    }
    if (size < MIN_PART || offset % MiB || size % MiB) throw new PlanError('Nieprawidłowy parametr: {0}', ['size'])
    checkFs(l, op.fs, size, op.label)
    if (op.letter && !/^[D-Z]$/.test(op.letter)) throw new PlanError('Nieprawidłowy parametr: {0}', ['letter'])
    return done([...parts, { ...freePart(offset, size), number: -1, kind: kindForFs(op.fs), fileSystem: op.fs === 'none' ? null : (WINDOWS_FS[op.fs] ?? op.fs), label: op.label || null, driveLetter: isLinuxFs(op.fs) ? null : op.letter || null, gptType: l.disk.partitionStyle === 'GPT' ? gptForFs(op.fs) : null, pending: 'create' }])
  }

  const p = parts.find((x) => x.offsetBytes === op.offset)
  if (!p) throw new PlanError('Tej partycji już nie ma na dysku.')
  const block = partBlock(l, p, op.type)
  if (block) throw block
  const replace = (patch: Partial<DiskPartition>) => done(parts.map((x) => (x === p ? { ...p, ...patch } : x)))

  switch (op.type) {
    case 'delete':
      return done(parts.filter((x) => x !== p))
    case 'format':
      checkFs(l, op.fs, p.sizeBytes, op.label)
      if (op.fs === 'none') throw new PlanError('Tego systemu plików nie można tu założyć.')
      return replace({ kind: kindForFs(op.fs), fileSystem: WINDOWS_FS[op.fs] ?? op.fs, label: op.label || null, freeBytes: null, driveLetter: isLinuxFs(op.fs) ? null : p.driveLetter, gptType: p.gptType ? gptForFs(op.fs) : null, encryption: null, pending: p.pending ?? 'format' })
    case 'resize': {
      if (!isInt(op.size) || op.size < MIN_PART || (op.offset + op.size) % MiB) throw new PlanError('Nieprawidłowy parametr: {0}', ['size'])
      if (op.size > growLimit(l, p)) throw new PlanError('Za partycją nie ma tyle wolnego miejsca. Wolne miejsce musi być zaraz za nią.')
      if (p.freeBytes !== null && op.size < p.sizeBytes - p.freeBytes) throw new PlanError('Za mało miejsca na dane, które są na tej partycji.')
      return replace({ sizeBytes: op.size, freeBytes: p.freeBytes === null ? null : p.freeBytes + op.size - p.sizeBytes, pending: p.pending ?? 'resize' })
    }
    case 'label': {
      const fs = (p.fileSystem ?? '').toLowerCase() as PartitionFs
      if (!labelValid(op.label, fs)) throw new PlanError('Etykieta: litery, cyfry, spacja, kropka, „-” i „_”, do {0} znaków.', [labelMax(fs)])
      return replace({ label: op.label || null, pending: p.pending ?? 'label' })
    }
    case 'letter':
      if (op.letter !== null && !/^[D-Z]$/.test(op.letter)) throw new PlanError('Nieprawidłowy parametr: {0}', ['letter'])
      return replace({ driveLetter: op.letter, pending: p.pending ?? 'letter' })
  }
}

export function simulate(l: DiskLayout, ops: PartOp[]): DiskLayout {
  return ops.reduce(applyOp, l)
}

/** Istniejace partycje, z ktorych plan usuwa dane. */
export function dataLoss(base: DiskLayout, ops: PartOp[]): DiskPartition[] {
  const real = base.partitions.filter((p) => p.kind !== 'free')
  if (ops.some((o) => o.type === 'clear')) return real
  const hit = new Set(ops.filter((o) => o.type === 'delete' || o.type === 'format').map((o) => (o as { offset: number }).offset))
  return real.filter((p) => hit.has(p.offsetBytes))
}

/** Operacje, ktore zmieniaja partycje istniejaca przed planem (reszta dotyczy partycji utworzonych w tym samym planie). */
export function opsOnExisting(base: DiskLayout, ops: PartOp[]): PartOp[] {
  const alive = new Set(base.partitions.filter((p) => p.kind !== 'free').map((p) => p.offsetBytes))
  const out: PartOp[] = []
  for (const o of ops) {
    if (o.type === 'clear') {
      alive.clear()
      out.push(o)
    } else if (o.type !== 'create' && o.type !== 'restore' && alive.has(o.offset)) {
      out.push(o)
      if (o.type === 'delete' || o.type === 'format') alive.delete(o.offset)
    }
  }
  return out
}

/** Zmniejszenie partycji i nowa partycja w odzyskanym miejscu. */
export function splitOps(p: DiskPartition, keepBytes: number, create: { fs: PartitionFs; label: string; letter: string | null }): PartOp[] {
  const cut = alignDown(p.offsetBytes + keepBytes)
  const end = alignDown(p.offsetBytes + p.sizeBytes)
  return [
    { type: 'resize', offset: p.offsetBytes, size: cut - p.offsetBytes },
    { type: 'create', offset: cut, size: end - cut, ...create }
  ]
}

const sameTable = (a: DiskPartition, b: DiskPartition) => a.offsetBytes === b.offsetBytes && a.sizeBytes === b.sizeBytes && (a.guid ?? '') === (b.guid ?? '')

/**
 * Porownuje prawdziwy dysk ze stanem oczekiwanym po operacji. Partycje, ktorych operacja nie dotyczyla,
 * musza byc co do bajta takie same. Zwraca opis roznicy albo null.
 */
export function verifyAfter(before: DiskLayout, op: PartOp, after: DiskLayout): string | null {
  const want = applyOp(before, op).partitions.filter((p) => p.kind !== 'free')
  const have = after.partitions.filter((p) => p.kind !== 'free')
  const target = op.type === 'clear' ? -1 : op.type === 'restore' ? op.part.offset : op.offset
  // Windows sam dodaje malutka partycje zarezerwowana (MSR) na nowym dysku GPT.
  const extra = have.filter((h) => !want.some((w) => w.offsetBytes === h.offsetBytes) && !(op.type === 'clear' && h.kind === 'msr'))
  if (extra.length) return `+${extra[0].offsetBytes}`
  for (const w of want) {
    const h = have.find((x) => x.offsetBytes === w.offsetBytes)
    if (!h) return `-${w.offsetBytes}`
    if (w.offsetBytes !== target) {
      if (!sameTable(w, h)) return `!${w.offsetBytes}`
    } else if (Math.abs(h.sizeBytes - w.sizeBytes) > MiB || h.sizeBytes > w.sizeBytes) return `${h.sizeBytes}/${w.sizeBytes}`
  }
  return null
}

/** Zapis ukladu dysku sprzed operacji. */
export interface TableSnapshot {
  uniqueId: string
  sizeBytes: number
  partitionStyle: string
  savedAt: number
  partitions: DiskPartition[]
}

/**
 * Usuniete partycje, ktore da sie odtworzyc: ich miejsce jest dalej w calosci wolne i nic pozniejszego
 * go nie zajmowalo (nowsze zapisy maja pierwszenstwo).
 */
export function lostPartitions(l: DiskLayout, snaps: TableSnapshot[]): LostPartition[] {
  const taken = l.partitions.filter((p) => p.kind !== 'free').map((p) => [p.offsetBytes, p.offsetBytes + p.sizeBytes])
  const out: LostPartition[] = []
  for (const s of snaps.filter((x) => x.uniqueId === l.disk.uniqueId && x.sizeBytes === l.disk.sizeBytes && x.partitionStyle === l.disk.partitionStyle).sort((a, b) => b.savedAt - a.savedAt)) {
    for (const p of s.partitions) {
      if (p.kind === 'free' || p.isExtended) continue
      const [a, b] = [p.offsetBytes, p.offsetBytes + p.sizeBytes]
      const clash = taken.some(([x, y]) => a < y && x < b)
      taken.push([a, b])
      if (clash || !p.fileSystem || !['basic', 'linux', 'efi'].includes(p.kind)) continue
      out.push({ offset: a, size: p.sizeBytes, gptType: p.gptType ?? null, mbrType: p.mbrType ?? null, guid: p.guid ?? null, kind: p.kind, fs: p.fileSystem, label: p.label, savedAt: s.savedAt })
    }
  }
  return out.sort((x, y) => x.offset - y.offset)
}
