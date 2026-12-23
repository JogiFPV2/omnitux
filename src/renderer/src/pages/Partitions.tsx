import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePageShown } from '@/lib/page'
import { ArrowRight, CircleCheck, Eraser, HardDrive, History, LoaderCircle, Lock, MoreHorizontal, MoveHorizontal, Paintbrush, Plus, RefreshCw, ShieldCheck, SplitSquareHorizontal, Tag, Trash2, TriangleAlert, Type, Undo2, Usb } from 'lucide-react'
import type { DiskLayout, DiskPartition, PartitionFs, SizeLimits } from '../../../shared/types'
import {
  applyOp, dataLoss, diskBlock, fingerprint, fsChoices, GiB, growLimit, isWindowsDisk, labelMax, labelValid, MiB, MIN_PART, partBlock, PlanError, simulate, splitOps, usable, WINDOWS_FS,
  type PartAction, type PartOp
} from '../../../shared/partplan'
import { PageHeader } from '@/components/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { Menu } from '@/components/ui/menu'
import { useToast } from '@/components/ui/toast'
import { Field, Input } from '@/components/ui/input'
import { cn, formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'
import { useIsoJob } from './Wsl'
import { LogView } from './Packages'
import { ProgressBar, Section, TaskBanner } from '@/components/layout'
import { useTask, useTaskList } from '@/lib/tasks'

/** Kolor i nazwa rodzaju partycji. Kolory biora sie z palety motywu (chart-1..5). */
const KIND: Record<string, { label: () => string; color: string }> = {
  efi: { label: () => tr('EFI'), color: 'var(--chart-1)' },
  msr: { label: () => tr('Zarezerwowana (MSR)'), color: 'color-mix(in oklab, var(--muted-foreground) 35%, var(--card))' },
  basic: { label: () => tr('Dane'), color: 'var(--chart-5)' },
  recovery: { label: () => tr('Odzyskiwanie'), color: 'var(--chart-4)' },
  linux: { label: () => tr('Linux'), color: 'var(--chart-3)' },
  swap: { label: () => tr('Swap'), color: 'var(--chart-2)' },
  unknown: { label: () => tr('Inna'), color: 'color-mix(in oklab, var(--muted-foreground) 25%, var(--card))' },
  free: { label: () => tr('Wolne miejsce'), color: 'transparent' }
}

function kindOf(p: DiskPartition) {
  return KIND[p.kind] ?? KIND.unknown
}

const planText = (e: unknown) => (e instanceof PlanError ? tr(e.key, ...e.args) : e instanceof Error ? e.message : String(e))
const partName = (p: DiskPartition) => [p.driveLetter ? `${p.driveLetter}:` : p.number > 0 ? `#${p.number}` : null, p.label].filter(Boolean).join(' ') || kindOf(p).label()

/** Partycje w proporcji do rozmiaru; ciemniejsza czesc = zajete miejsce. */
function Bar({ layout, small }: { layout: DiskLayout; small?: boolean }) {
  const total = layout.disk.sizeBytes || 1
  return (
    <div className={cn('flex w-full gap-1 overflow-hidden', small ? 'h-9' : 'h-14')}>
      {layout.partitions.map((p) => {
        const share = p.sizeBytes / total
        const used = p.freeBytes !== null ? 1 - p.freeBytes / p.sizeBytes : 0
        return (
          <div
            key={`${p.number}-${p.offsetBytes}`}
            title={`${partName(p)} · ${formatBytes(p.sizeBytes)}`}
            style={{ flexGrow: share, flexBasis: 0, minWidth: 10, background: kindOf(p).color }}
            className={cn('relative overflow-hidden rounded-[12px] text-[#1d1d1b]', p.kind === 'free' && 'border-2 border-dashed border-border text-muted-foreground', p.pending && 'ring-2 ring-primary ring-inset')}
          >
            {used > 0 && <span className="absolute inset-y-0 left-0 bg-black/15" style={{ width: `${used * 100}%` }} />}
            {share > 0.09 && (
              <span className="relative flex h-full min-w-0 flex-col justify-center px-3 text-[11px] leading-tight">
                <span className="truncate font-semibold">{partName(p)}</span>
                {!small && <span className="truncate opacity-80">{formatBytes(p.sizeBytes)}</span>}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}

type Action =
  | { type: 'clear'; layout: DiskLayout }
  | { type: 'create'; layout: DiskLayout; free: DiskPartition }
  | { type: 'format' | 'resize' | 'split' | 'label' | 'letter'; layout: DiskLayout; part: DiskPartition }

const pendingText: Record<NonNullable<DiskPartition['pending']>, () => string> = {
  create: () => tr('nowa'),
  format: () => tr('do sformatowania'),
  resize: () => tr('nowy rozmiar'),
  label: () => tr('nowa etykieta'),
  letter: () => tr('nowa litera'),
  restore: () => tr('do przywrócenia')
}

function Row({ p, layout, locked, onAction, onAdd }: { p: DiskPartition; layout: DiskLayout; locked: boolean; onAction(a: Action): void; onAdd(ops: PartOp[]): void }) {
  const k = kindOf(p)
  const block = (a: PartAction) => {
    const e = partBlock(layout, p, a)
    return e ? tr(e.key, ...e.args) : undefined
  }
  const canCreate = p.kind === 'free' && !diskBlock(layout) && ['GPT', 'MBR'].includes(layout.disk.partitionStyle)
  const lost = p.kind === 'free' ? (layout.lost ?? []).filter((x) => x.offset >= p.offsetBytes && x.offset + x.size <= p.offsetBytes + p.sizeBytes) : []
  // Najwazniejszy powod blokady pokazujemy w wierszu, zeby bylo wiadomo, czemu nie ma dzialan.
  const reasons = p.kind === 'free' ? [] : (['delete', 'format', 'resize', 'label', 'letter'] as const).map(block)
  const allBlocked = reasons.length > 0 && reasons.every(Boolean)
  const ntfs = (p.fileSystem ?? '').toUpperCase() === 'NTFS'
  const item = (a: PartAction, label: string, icon: ReactNode, onClick: () => void, extra: object = {}) => ({ label, icon, onClick, disabled: !!block(a), hint: block(a), ...extra })
  return (
    <div className="py-2">
      <div className="grid grid-cols-[20px_1.5fr_1.1fr_1.1fr_80px_36px] items-center gap-3 text-sm">
        <span className={cn('size-4 rounded-full', p.kind === 'free' && 'border-2 border-dashed border-border')} style={{ background: k.color }} />
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{p.label || k.label()}</span>
          {p.driveLetter && <Badge className="font-mono">{p.driveLetter}:</Badge>}
          {p.pending && <Badge tone="primary" className="whitespace-nowrap">{pendingText[p.pending]()}</Badge>}
          {(p.isSystem || p.isBoot) && <Badge tone="warning">{p.isBoot ? tr('Windows') : tr('Rozruch')}</Badge>}
          {p.encryption && (
            <span title={p.encryption === 'locked' ? tr('BitLocker: zablokowana') : tr('BitLocker')} className="text-muted-foreground [&_svg]:size-3.5">
              <Lock />
            </span>
          )}
        </span>
        <span className="truncate font-mono text-xs text-muted-foreground">{p.kind === 'free' ? '—' : [p.number > 0 ? `#${p.number}` : null, p.label ? k.label() : null, p.fileSystem].filter(Boolean).join(' · ')}</span>
        <span className="truncate text-xs text-muted-foreground" title={allBlocked ? reasons[0] : undefined}>
          {allBlocked ? reasons[0] : p.freeBytes !== null ? tr('wolne {0}', formatBytes(Math.max(0, p.freeBytes))) : ''}
        </span>
        <span className="text-right font-mono text-xs">{formatBytes(p.sizeBytes)}</span>
        <span className="flex justify-end">
          {canCreate && !locked && (
            <Button variant="ghost" size="icon" className="size-8" title={tr('Utwórz partycję')} onClick={() => onAction({ type: 'create', layout, free: p })}>
              <Plus />
            </Button>
          )}
          {p.kind !== 'free' && p.number > 0 && !allBlocked && !locked && (
            <Menu
              trigger={(toggle) => (
                <Button variant="ghost" size="icon" className="size-8" title={tr('Działania')} onClick={toggle}>
                  <MoreHorizontal />
                </Button>
              )}
              items={[
                ...(ntfs ? [item('resize', tr('Podziel na dwie…'), <SplitSquareHorizontal />, () => onAction({ type: 'split', layout, part: p }))] : []),
                item('resize', tr('Zmień rozmiar…'), <MoveHorizontal />, () => onAction({ type: 'resize', layout, part: p })),
                item('label', tr('Zmień etykietę…'), <Tag />, () => onAction({ type: 'label', layout, part: p })),
                item('letter', tr('Zmień literę…'), <Type />, () => onAction({ type: 'letter', layout, part: p })),
                item('format', tr('Formatuj…'), <Paintbrush />, () => onAction({ type: 'format', layout, part: p }), { separatorBefore: true }),
                item('delete', tr('Usuń partycję'), <Trash2 />, () => onAdd([{ type: 'delete', offset: p.offsetBytes }]), { danger: true })
              ]}
            />
          )}
        </span>
      </div>
      {!locked &&
        lost.map((x) => (
          <div key={x.offset} className="mt-2 ml-8 flex items-center gap-3 rounded-xl border border-dashed px-3 py-2 text-xs">
            <History className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">{tr('Usunięta partycja: {0}', [x.label, x.fs, formatBytes(x.size), new Date(x.savedAt).toLocaleDateString()].filter(Boolean).join(' · '))}</span>
            <Button variant="outline" size="sm" onClick={() => onAdd([{ type: 'restore', part: x }])}>
              <Undo2 /> {tr('Przywróć')}
            </Button>
          </div>
        ))}
    </div>
  )
}

function opText(l: DiskLayout, op: PartOp): string {
  const p = 'offset' in op ? l.partitions.find((x) => x.kind !== 'free' && x.offsetBytes === op.offset) : undefined
  const name = p ? partName(p) : ''
  switch (op.type) {
    case 'clear':
      return tr('Wyczyść cały dysk i utwórz pustą tablicę GPT')
    case 'create':
      return tr('Utwórz partycję {0}, {1}', [WINDOWS_FS[op.fs] ?? op.fs, op.label].filter(Boolean).join(' '), formatBytes(op.size))
    case 'delete':
      return tr('Usuń partycję {0}', name)
    case 'format':
      return tr('Formatuj partycję {0} jako {1}', name, WINDOWS_FS[op.fs] ?? op.fs)
    case 'resize':
      return p && op.size < p.sizeBytes ? tr('Zmniejsz partycję {0} z {1} do {2}', name, formatBytes(p.sizeBytes), formatBytes(op.size)) : tr('Powiększ partycję {0} z {1} do {2}', name, formatBytes(p?.sizeBytes ?? 0), formatBytes(op.size))
    case 'label':
      return tr('Zmień etykietę {0} na „{1}”', name, op.label)
    case 'letter':
      return op.letter ? tr('Zmień literę {0} na {1}:', name, op.letter) : tr('Usuń literę partycji {0}', name)
    case 'restore':
      return tr('Przywróć partycję {0}', [op.part.label, op.part.fs, formatBytes(op.part.size)].filter(Boolean).join(' '))
  }
}

const opTexts = (base: DiskLayout, ops: PartOp[]) => ops.map((op, i) => opText(simulate(base, ops.slice(0, i)), op))

function PlanSteps({ base, ops }: { base: DiskLayout; ops: PartOp[] }) {
  return (
    <ol className="grid gap-1.5 text-sm">
      {opTexts(base, ops).map((t, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="w-4 shrink-0 text-right text-muted-foreground tabular-nums">{i + 1}</span>
          <span>{t}</span>
        </li>
      ))}
    </ol>
  )
}

function DiskCard({ base, ops, locked, onAction, onAdd, onUndo, onDiscard, onApply, onOnline }: { base: DiskLayout; ops: PartOp[]; locked: boolean; onAction(a: Action): void; onAdd(ops: PartOp[]): void; onUndo(): void; onDiscard(): void; onApply(): void; onOnline(): void }) {
  const d = base.disk
  const layout = useMemo(() => {
    const next = simulate(base, ops)
    // Przywracac mozna tylko to, co bylo do przywrocenia przed planem i dalej lezy w wolnym miejscu.
    return { ...next, lost: base.lost }
  }, [base, ops])
  const windows = isWindowsDisk(base)
  const block = diskBlock(base)
  const canClear = !windows && !d.managed && d.healthy !== false && !locked
  return (
    <Card className="border p-5">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex size-11 items-center justify-center rounded-full bg-accent [&_svg]:size-5">{d.busType === 'USB' ? <Usb /> : <HardDrive />}</div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[15px]">
            {tr('Dysk')} {d.number} · {d.name}
          </p>
          <p className="font-mono text-xs text-muted-foreground">
            {formatBytes(d.sizeBytes)} · {d.partitionStyle || tr('bez tablicy partycji')} · {d.busType}
          </p>
        </div>
        {windows && <Badge tone="warning">{tr('Dysk z Windowsem')}</Badge>}
        {canClear && (
          <Button variant="outline" size="sm" onClick={() => onAction({ type: 'clear', layout })}>
            <Eraser /> {d.partitionStyle === 'RAW' ? tr('Przygotuj dysk (GPT)') : tr('Wyczyść dysk')}
          </Button>
        )}
      </div>
      {block && (
        <div className="mb-3 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
          <TriangleAlert className="size-4 shrink-0" /> {tr(block.key, ...block.args)}
          {d.isOffline && !d.managed && (
            <Button variant="outline" size="sm" disabled={locked} onClick={onOnline}>
              {tr('Włącz dysk')}
            </Button>
          )}
        </div>
      )}
      {ops.length > 0 && (
        <div className="mb-3 opacity-70">
          <p className="mb-1.5 text-xs text-muted-foreground">{tr('Teraz')}</p>
          <Bar layout={base} small />
          <p className="mt-3 mb-1.5 text-xs text-muted-foreground">{tr('Po zmianach')}</p>
        </div>
      )}
      <Bar layout={layout} />
      <div className="mt-3 divide-y">
        {layout.partitions.map((p) => (
          <Row key={`${p.number}-${p.offsetBytes}`} p={p} layout={layout} locked={locked} onAction={onAction} onAdd={onAdd} />
        ))}
        {layout.partitions.length === 0 && <p className="py-3 text-sm text-muted-foreground">{tr('Dysk jest pusty.')}</p>}
      </div>
      {ops.length > 0 && (
        <div className="mt-4 rounded-2xl border border-primary/25 bg-primary/[0.06] p-4">
          <p className="mb-3 text-sm font-semibold">{tr('Plan zmian. Na dysku nic się jeszcze nie zmieniło.')}</p>
          <PlanSteps base={base} ops={ops} />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={onApply} disabled={locked}>
              <ArrowRight /> {tr('Zastosuj zmiany ({0})', ops.length)}
            </Button>
            <Button size="sm" variant="outline" onClick={onUndo} disabled={locked}>
              <Undo2 /> {tr('Cofnij ostatnią')}
            </Button>
            <Button size="sm" variant="ghost" onClick={onDiscard} disabled={locked}>
              {tr('Odrzuć plan')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}

type Plans = Record<number, { base: string; ops: PartOp[] }>

export function PartitionsPage() {
  const toast = useToast()
  const [layouts, setLayouts] = useState<DiskLayout[] | null>(null)
  const [usedLetters, setUsedLetters] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const [plans, setPlans] = useState<Plans>({})
  const [applying, setApplying] = useState<{ layout: DiskLayout; ops: PartOp[] } | null>(null)
  const job = useIsoJob()
  const ops = useTaskList((t) => t.kind === 'disk-op')
  const locked = useTaskList((t) => (t.kind === 'disk-op' || t.kind === 'disk-install') && t.state === 'running').length > 0

  const load = useCallback(async () => {
    setBusy(true)
    const res = await window.omnitux.listPartitions()
    setBusy(false)
    if (res.ok) {
      setLayouts(res.layouts)
      setUsedLetters(res.usedLetters)
      setError(null)
      // Plan pasuje tylko do stanu dysku, na ktorym powstal.
      setPlans((old) => Object.fromEntries(Object.entries(old).filter(([n, p]) => res.layouts.some((l) => l.disk.number === Number(n) && fingerprint(l) === p.base))))
    } else setError(res.error)
  }, [])

  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    if (job.result) load()
  }, [job.result, load])
  usePageShown('partitions', () => !locked && load())

  const add = (disk: number, next: PartOp[]) => {
    const base = layouts?.find((l) => l.disk.number === disk)
    if (!base) return
    const all = [...(plans[disk]?.ops ?? []), ...next]
    try {
      simulate(base, all)
      setPlans((p) => ({ ...p, [disk]: { base: fingerprint(base), ops: all } }))
      setAction(null)
    } catch (e) {
      toast.push('error', planText(e))
    }
  }
  const drop = (disk: number, keep: number) =>
    setPlans((p) => {
      const { [disk]: cur, ...rest } = p
      const left = cur?.ops.slice(0, keep) ?? []
      return left.length ? { ...rest, [disk]: { ...cur, ops: left } } : rest
    })
  const letters = 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((x) => !usedLetters.includes(x) && !Object.values(plans).some((p) => p.ops.some((o) => (o.type === 'create' || o.type === 'letter') && o.letter === x)))

  return (
    <>
      <PageHeader
        title={tr('Partycje')}
        description={tr('Dziel, twórz i zmieniaj partycje bez restartu, także na dysku z Windowsem. Zmiany trafiają najpierw do planu, a na dysk dopiero po „Zastosuj”.')}
        action={
          <Button variant="outline" onClick={load} disabled={busy || locked}>
            <RefreshCw className={cn(busy && 'animate-spin')} /> {tr('Odśwież')}
          </Button>
        }
      />
      {error && <p className="mb-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      {!applying && ops.map((t) => <TaskBanner key={t.id} task={t} />)}
      {!layouts && !error && <ProgressBar percent={-1} className="mb-4" />}
      {layouts && (
        <Section title={tr('Dyski')} count={layouts.length}>
          <div className="flex flex-col gap-4">
            {layouts.map((l) => {
              const n = l.disk.number
              const plan = plans[n]?.base === fingerprint(l) ? plans[n].ops : []
              return (
                <DiskCard
                  key={n}
                  base={l}
                  ops={plan}
                  locked={locked}
                  onAction={setAction}
                  onAdd={(o) => add(n, o)}
                  onUndo={() => drop(n, plan.length - 1)}
                  onDiscard={() => drop(n, 0)}
                  onOnline={async () => {
                    const r = await window.omnitux.disk.online(n)
                    if (!r.ok) toast.push('error', r.error)
                    load()
                  }}
                  onApply={() => {
                    job.reset()
                    setApplying({ layout: l, ops: plan })
                  }}
                />
              )
            })}
          </div>
        </Section>
      )}
      {action && <ActionDialog key={action.type} action={action} letters={letters} onClose={() => setAction(null)} onAdd={(o) => add(action.layout.disk.number, o)} />}
      {applying && <ApplyDialog layout={applying.layout} ops={applying.ops} job={job} onClose={() => setApplying(null)} />}
    </>
  )
}

const FS_LABEL: Partial<Record<PartitionFs, string>> = { ext4: 'ext4 (Linux)', btrfs: 'Btrfs (Linux)', xfs: 'XFS (Linux)', swap: 'swap (Linux)', ntfs: 'NTFS (Windows)', exfat: 'exFAT', fat32: 'FAT32' }

const comma = (n: number) => String(n).replace('.', ',')
const toGb = (b: number) => Math.round((b / GiB) * 100) / 100

function Select({ value, onChange, options, disabled }: { value: string; onChange(v: string): void; options: { value: string; label: string }[]; disabled?: boolean }) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-pill border border-input bg-card px-4 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** Suwak i pole w GB. Wartosc w bajtach, zawsze wielokrotnosc 1 MiB. */
function SizeField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange(v: number): void }) {
  const [text, setText] = useState<string | null>(null)
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v / MiB) * MiB))
  return (
    <Field label={label} hint={tr('Od {0} do {1} GB', comma(toGb(min)), comma(toGb(max)))}>
      <div className="flex items-center gap-3">
        <input type="range" aria-label={label} min={0} max={1000} value={max > min ? ((value - min) / (max - min)) * 1000 : 1000} onChange={(e) => { setText(null); onChange(clamp(min + ((max - min) * Number(e.target.value)) / 1000)) }} className="min-w-0 flex-1 accent-primary" />
        <Input
          className="w-28 shrink-0 text-right"
          inputMode="decimal"
          value={text ?? comma(toGb(value))}
          onChange={(e) => {
            const t = e.target.value.replace(/[^0-9.,]/g, '')
            setText(t)
            const v = Number(t.replace(',', '.'))
            if (Number.isFinite(v) && v > 0) onChange(clamp(v * GiB))
          }}
          onBlur={() => setText(null)}
        />
        <span className="text-xs text-muted-foreground">GB</span>
      </div>
    </Field>
  )
}

/** Okno jednej operacji. Wynik trafia do planu, nie na dysk. */
function ActionDialog({ action, letters, onClose, onAdd }: { action: Action; letters: string[]; onClose(): void; onAdd(ops: PartOp[]): void }) {
  const { layout } = action
  const part = 'part' in action ? action.part : null
  const room = action.type === 'create' ? usable(layout, action.free) : null
  const sizing = action.type === 'resize' || action.type === 'split'
  const [size, setSize] = useState(room ? room.size : (part?.sizeBytes ?? 0))
  const newSize = action.type === 'split' && part ? part.sizeBytes - size : size
  const choices = fsChoices(layout, action.type === 'format' && part ? part.sizeBytes : newSize)
  const [fsPick, setFs] = useState<PartitionFs>(isWindowsDisk(layout) || action.type === 'split' ? 'ntfs' : 'ext4')
  const fs = choices.includes(fsPick) ? fsPick : 'ntfs'
  const [label, setLabel] = useState(action.type === 'label' ? (part?.label ?? '') : '')
  const [letter, setLetter] = useState<string>(action.type === 'letter' ? (part?.driveLetter ?? '-') : '')
  const [limits, setLimits] = useState<SizeLimits | null>(null)
  const [round, setRound] = useState(0)
  const [hibBusy, setHibBusy] = useState(false)

  useEffect(() => {
    if (!sizing || !part) return
    let alive = true
    setLimits(null)
    window.omnitux.disk.supportedSize(layout.disk.number, part.offsetBytes).then((r) => {
      if (!alive) return
      setLimits(r)
      if (r.ok && action.type === 'split') setSize(Math.min(part.sizeBytes - MIN_PART, Math.max(Math.ceil(r.min / MiB) * MiB, Math.round(part.sizeBytes / 2 / MiB) * MiB)))
    })
    return () => {
      alive = false
    }
  }, [round]) // eslint-disable-line react-hooks/exhaustive-deps

  const labelFs = action.type === 'label' ? ((part?.fileSystem ?? '').toLowerCase() as PartitionFs) : fs
  const labelOk = labelValid(label, labelFs)
  const isWin = !!WINDOWS_FS[fs]
  const labelField = (
    <Field label={tr('Etykieta')} hint={labelOk ? undefined : tr('Etykieta: litery, cyfry, spacja, kropka, „-” i „_”, do {0} znaków.', labelMax(labelFs))}>
      <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr('np. Dane')} />
    </Field>
  )
  const fsField = (
    <Field label={tr('System plików')} hint={isWindowsDisk(layout) ? tr('Na dysku z Windowsem można zakładać tylko systemy plików Windows.') : undefined}>
      <Select value={fs} onChange={(v) => setFs(v as PartitionFs)} options={choices.map((v) => ({ value: v, label: FS_LABEL[v] ?? v }))} />
    </Field>
  )
  const letterField = (keep?: string | null) => (
    <Field label={tr('Litera')}>
      <Select value={letter} onChange={setLetter} options={[...(action.type === 'letter' ? [] : [{ value: '', label: tr('Pierwsza wolna') }]), ...(keep ? [{ value: keep, label: `${keep}:` }] : []), ...letters.map((x) => ({ value: x, label: `${x}:` })), { value: '-', label: tr('Bez litery') }]} />
    </Field>
  )
  const newPart = { fs, label, letter: !isWin || letter === '-' ? null : letter }

  let title = ''
  let description = ''
  let body: ReactNode = null
  let ops: PartOp[] | null = null

  if (action.type === 'clear') {
    title = layout.disk.partitionStyle === 'RAW' ? tr('Przygotuj dysk {0}', layout.disk.number) : tr('Wyczyść dysk {0}', layout.disk.number)
    description = tr('Wszystkie partycje i dane na dysku „{0}” zostaną usunięte. Powstanie pusta tablica GPT.', layout.disk.name)
    ops = [{ type: 'clear' }]
  } else if (action.type === 'create' && room) {
    title = tr('Nowa partycja na dysku {0}', layout.disk.number)
    description = tr('Wolne miejsce: {0}', formatBytes(room.size))
    ops = labelOk ? [{ type: 'create', offset: room.offset, size, ...newPart }] : null
    body = (
      <div className="grid gap-4">
        <SizeField label={tr('Rozmiar (GB)')} value={size} min={MIN_PART} max={room.size} onChange={setSize} />
        {fsField}
        {labelField}
        {isWin && letterField()}
      </div>
    )
  } else if (action.type === 'format' && part) {
    title = tr('Formatuj partycję {0}', partName(part))
    description = tr('Wszystkie dane na tej partycji zostaną usunięte.')
    ops = labelOk ? [{ type: 'format', offset: part.offsetBytes, fs, label }] : null
    body = (
      <div className="grid gap-4">
        {fsField}
        {labelField}
      </div>
    )
  } else if (action.type === 'label' && part) {
    title = tr('Etykieta partycji {0}', partName(part))
    ops = labelOk && label !== (part.label ?? '') ? [{ type: 'label', offset: part.offsetBytes, label }] : null
    body = labelField
  } else if (action.type === 'letter' && part) {
    title = tr('Litera partycji {0}', partName(part))
    description = tr('Programy i skróty, które używają starej litery, przestaną działać.')
    const next = letter === '-' ? null : letter
    ops = next !== part.driveLetter ? [{ type: 'letter', offset: part.offsetBytes, letter: next }] : null
    body = letterField(part.driveLetter)
  } else if (part) {
    const split = action.type === 'split'
    title = split ? tr('Podziel partycję {0}', partName(part)) : tr('Zmień rozmiar partycji {0}', partName(part))
    description = split ? tr('Partycja się zmniejszy, a z odzyskanego miejsca powstanie druga. Pliki zostają.') : tr('Dane zostają. Mimo to zrób kopię ważnych plików.')
    if (!limits) body = <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" /> {tr('Sprawdzam możliwe rozmiary…')}</p>
    else if (!limits.ok) body = <p className="text-sm text-destructive">{limits.error}</p>
    else {
      const min = Math.max(MIN_PART, Math.ceil(limits.min / MiB) * MiB)
      const max = split ? part.sizeBytes - MIN_PART : growLimit(layout, part)
      const stuck = limits.min > part.sizeBytes / 2 && part.freeBytes !== null && part.sizeBytes - part.freeBytes < limits.min * 0.9
      if (min <= max) {
        // Koniec partycji zawsze na granicy 1 MiB.
        const end = Math.floor((part.offsetBytes + size) / MiB) * MiB
        const aligned = end - part.offsetBytes
        if (split) ops = labelOk ? splitOps(part, size, newPart) : null
        else ops = aligned !== part.sizeBytes && Math.abs(size - part.sizeBytes) >= MiB && aligned >= limits.min ? [{ type: 'resize', offset: part.offsetBytes, size: aligned }] : null
      }
      body = (
        <div className="grid gap-4">
          {min > max ? (
            <p className="text-sm text-destructive">{tr('Tej partycji nie da się teraz zmniejszyć.')}</p>
          ) : (
            <SizeField label={split ? tr('Zostaje dla {0} (GB)', partName(part)) : tr('Nowy rozmiar (GB)')} value={size} min={min} max={max} onChange={setSize} />
          )}
          {split && min <= max && (
            <>
              <p className="text-sm">{tr('Nowa partycja: {0}', formatBytes(newSize))}</p>
              {fsField}
              {labelField}
              {isWin && letterField()}
            </>
          )}
          {!split && max === part.sizeBytes && <p className="text-xs text-muted-foreground">{tr('Żeby powiększyć, wolne miejsce musi być zaraz za tą partycją.')}</p>}
          {stuck && (
            <div className="rounded-xl border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
              <p>{limits.blocker ? tr('Mniej się nie da, bo Windows nie umie przesunąć pliku {0}.', limits.blocker) : tr('Mniej się nie da, bo Windows trzyma na końcu partycji pliki, których nie umie przesunąć.')}</p>
              {limits.hibernation && (
                <>
                  <p className="mt-1">{tr('Często pomaga wyłączenie hibernacji. Wyłącza też szybkie uruchamianie. Restart nie jest potrzebny.')}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    disabled={hibBusy}
                    onClick={async () => {
                      setHibBusy(true)
                      const r = await window.omnitux.disk.hibernateOff()
                      setHibBusy(false)
                      if (r.ok) setRound((n) => n + 1)
                      else setLimits({ ok: false, error: r.error })
                    }}
                  >
                    {tr('Wyłącz hibernację i sprawdź ponownie')}
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      )
    }
  }

  let problem = ''
  if (ops) {
    try {
      ops.reduce(applyOp, layout)
    } catch (e) {
      problem = planText(e)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr('Anuluj')}
          </Button>
          <Button disabled={!ops || !!problem} onClick={() => ops && onAdd(ops)}>
            {tr('Dodaj do planu')}
          </Button>
        </>
      }
    >
      {body}
      {problem && <p className="mt-3 text-xs text-destructive">{problem}</p>}
    </Dialog>
  )
}

/** Podsumowanie planu, potwierdzenie i przebieg. */
function ApplyDialog({ layout, ops, job, onClose }: { layout: DiskLayout; ops: PartOp[]; job: ReturnType<typeof useIsoJob>; onClose(): void }) {
  const n = layout.disk.number
  const task = useTask(job.id)
  const [confirm, setConfirm] = useState('')
  const [starting, setStarting] = useState(false)
  const [distros, setDistros] = useState<string[]>([])
  const loss = useMemo(() => dataLoss(layout, ops), [layout, ops])
  const started = job.running || job.result !== null
  const resizes = ops.some((o) => o.type === 'resize')

  // Dyski dystrybucji WSL to zwykle pliki, latwo o nich zapomniec.
  useEffect(() => {
    const gone = loss.map((p) => p.driveLetter).filter(Boolean)
    if (!gone.length) return
    window.omnitux.wsl.list().then((r) => r.ok && setDistros(r.distros.filter((d) => gone.includes((d.basePath ?? '').replace(/^\\\\\?\\/, '').charAt(0).toUpperCase())).map((d) => d.name)))
  }, [loss])

  return (
    <Dialog
      open
      className="max-w-xl"
      onClose={onClose}
      title={tr('Zastosuj zmiany na dysku {0}', n)}
      description={started ? undefined : `${layout.disk.name} · ${formatBytes(layout.disk.sizeBytes)}`}
      footer={
        started ? (
          <Button onClick={onClose}>{job.running ? tr('Schowaj okno') : tr('Zamknij')}</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {tr('Anuluj')}
            </Button>
            <Button
              variant={loss.length ? 'destructive' : 'default'}
              disabled={starting || (loss.length > 0 && confirm !== String(n))}
              onClick={async () => {
                setStarting(true)
                await job.start(() => window.omnitux.disk.apply({ disk: n, base: fingerprint(layout), ops, confirm }))
                setStarting(false)
              }}
            >
              {tr('Zastosuj zmiany ({0})', ops.length)}
            </Button>
          </>
        )
      }
    >
      {started ? (
        <div className="grid gap-3">
          {job.running && (
            <div>
              <p className="mb-2 text-sm">{task?.step ?? tr('Trwa…')}</p>
              <ProgressBar percent={task?.percent ?? -1} />
              <p className="mt-2 text-xs text-muted-foreground">{tr('Nie wyłączaj komputera i nie odłączaj dysku.')}</p>
            </div>
          )}
          {job.result && !job.result.ok && <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{job.result.error}</div>}
          {job.result?.ok && (
            <p className="flex items-center gap-2 text-sm">
              <CircleCheck className="size-4 text-emerald-500" /> {tr('Gotowe. Wszystko działa od razu, bez restartu.')}
            </p>
          )}
          <LogView text={job.output} running={job.running} />
        </div>
      ) : (
        <div className="grid gap-4">
          <PlanSteps base={layout} ops={ops} />
          {loss.length > 0 ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-destructive">
                <TriangleAlert className="size-4" /> {tr('Te dane zostaną usunięte')}
              </p>
              <ul className="mb-3 grid gap-1 text-sm">
                {loss.map((p) => (
                  <li key={p.offsetBytes}>
                    {partName(p)} · {formatBytes(p.sizeBytes)}
                    {p.freeBytes !== null && ` · ${tr('zajęte {0}', formatBytes(Math.max(0, p.sizeBytes - p.freeBytes)))}`}
                  </li>
                ))}
              </ul>
              {distros.length > 0 && <p className="mb-3 text-sm">{tr('Są tam też dystrybucje WSL: {0}', distros.join(', '))}</p>}
              <Field label={tr('Wpisz numer dysku ({0}), żeby potwierdzić', n)}>
                <Input value={confirm} onChange={(e) => setConfirm(e.target.value.trim())} inputMode="numeric" autoFocus />
              </Field>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm">
              <ShieldCheck className="size-4 text-emerald-500" /> {tr('Ten plan nie usuwa żadnych plików.')}
            </p>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {tr('Najpierw sprawdzę dysk i zapiszę kopię tablicy partycji. Po każdym kroku porównam dysk z planem i przy różnicy się zatrzymam.')}{' '}
            {resizes && tr('Kopia ważnych plików na innym dysku to nadal dobry pomysł: przed awarią dysku lub prądu nic innego nie chroni.')}
          </p>
        </div>
      )}
    </Dialog>
  )
}
