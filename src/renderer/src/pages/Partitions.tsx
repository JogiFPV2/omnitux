import { useCallback, useEffect, useState } from 'react'
import { usePageShown } from '@/lib/page'
import { Eraser, HardDrive, Lock, MoreHorizontal, MoveHorizontal, Paintbrush, Plus, RefreshCw, Trash2, Usb } from 'lucide-react'
import type { DiskLayout, DiskPartition, PartitionFs } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { Menu } from '@/components/ui/menu'
import { Field, Input } from '@/components/ui/input'
import { cn, formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'
import { useIsoJob } from './Wsl'
import { LogView } from './Packages'
import { ProgressBar, Section, TaskBanner } from '@/components/layout'
import { useTaskList } from '@/lib/tasks'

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

function Bar({ layout }: { layout: DiskLayout }) {
  const total = layout.disk.sizeBytes || 1
  return (
    <div className="flex h-14 w-full gap-1 overflow-hidden">
      {layout.partitions.map((p) => (
        <div
          key={`${p.number}-${p.offsetBytes}`}
          title={`${kindOf(p).label()} · ${formatBytes(p.sizeBytes)}`}
          style={{ flexGrow: p.sizeBytes / total, flexBasis: 0, minWidth: 10, background: kindOf(p).color }}
          className={cn('rounded-[14px] text-[#1d1d1b]', p.kind === 'free' && 'border-2 border-dashed border-border')}
        />
      ))}
    </div>
  )
}

type Action =
  | { type: 'clear'; layout: DiskLayout }
  | { type: 'create'; layout: DiskLayout; free: DiskPartition }
  | { type: 'format' | 'resize' | 'delete'; layout: DiskLayout; part: DiskPartition }

function Row({ p, layout, editable, onAction }: { p: DiskPartition; layout: DiskLayout; editable: boolean; onAction(a: Action): void }) {
  const k = kindOf(p)
  const used = p.freeBytes !== null && p.sizeBytes > 0 ? Math.round(((p.sizeBytes - p.freeBytes) / p.sizeBytes) * 100) : null
  const ntfs = (p.fileSystem ?? '').toUpperCase() === 'NTFS'
  return (
    <div className="grid grid-cols-[28px_1.4fr_1fr_1fr_110px_40px] items-center gap-3 py-2 text-sm">
      <span className={cn('size-4 rounded-full', p.kind === 'free' && 'border-2 border-dashed border-border')} style={{ background: k.color }} />
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{p.label || k.label()}</span>
        {p.driveLetter && <Badge className="font-mono">{p.driveLetter}:</Badge>}
        {(p.isSystem || p.isBoot) && <Badge tone="warning">{p.isBoot ? tr('Windows') : tr('Rozruch')}</Badge>}
      </span>
      <span className="truncate font-mono text-xs text-muted-foreground">{p.number ? [`#${p.number}`, p.label ? k.label() : null, p.fileSystem].filter(Boolean).join(' · ') : '—'}</span>
      <span className="text-xs text-muted-foreground">{used !== null ? tr('zajęte {0}%', used) : ''}</span>
      <span className="text-right font-mono text-xs">{formatBytes(p.sizeBytes)}</span>
      <span className="flex justify-end">
        {editable && p.kind === 'free' && (
          <Button variant="ghost" size="icon" className="size-8" title={tr('Utwórz partycję')} onClick={() => onAction({ type: 'create', layout, free: p })}>
            <Plus />
          </Button>
        )}
        {editable && p.kind !== 'free' && p.number > 0 && (
          <Menu
            trigger={(toggle) => (
              <Button variant="ghost" size="icon" className="size-8" title={tr('Działania')} onClick={toggle}>
                <MoreHorizontal />
              </Button>
            )}
            items={[
              { label: tr('Formatuj…'), icon: <Paintbrush />, onClick: () => onAction({ type: 'format', layout, part: p }) },
              { label: tr('Zmień rozmiar…'), icon: <MoveHorizontal />, disabled: !ntfs, onClick: () => onAction({ type: 'resize', layout, part: p }) },
              { label: tr('Usuń partycję…'), icon: <Trash2 />, danger: true, separatorBefore: true, onClick: () => onAction({ type: 'delete', layout, part: p }) }
            ]}
          />
        )}
      </span>
    </div>
  )
}

function DiskCard({ layout, onAction }: { layout: DiskLayout; onAction(a: Action): void }) {
  const d = layout.disk
  const windows = d.isSystem || d.isBoot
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
        {windows && (
          <Badge tone="warning">
            <Lock /> {tr('Dysk z Windowsem')}
          </Badge>
        )}
        {d.isOffline && <Badge>{tr('offline')}</Badge>}
        {!windows && (
          <Button variant="outline" size="sm" onClick={() => onAction({ type: 'clear', layout })}>
            <Eraser /> {d.partitionStyle === 'RAW' ? tr('Przygotuj dysk (GPT)') : tr('Wyczyść dysk')}
          </Button>
        )}
      </div>
      <Bar layout={layout} />
      <div className="mt-3 divide-y">
        {layout.partitions.map((p) => (
          <Row key={`${p.number}-${p.offsetBytes}`} p={p} layout={layout} editable={!windows} onAction={onAction} />
        ))}
        {layout.partitions.length === 0 && <p className="py-3 text-sm text-muted-foreground">{tr('Dysk jest pusty.')}</p>}
      </div>
    </Card>
  )
}

export function PartitionsPage() {
  const [layouts, setLayouts] = useState<DiskLayout[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [action, setAction] = useState<Action | null>(null)
  const ops = useTaskList((t) => t.kind === 'disk-op')

  const load = useCallback(async () => {
    setBusy(true)
    const res = await window.omnitux.listPartitions()
    setBusy(false)
    if (res.ok) {
      setLayouts(res.layouts)
      setError(null)
    } else setError(res.error)
  }, [])

  useEffect(() => {
    load()
  }, [load])
  usePageShown('partitions', () => ops.every((t) => t.state !== 'running') && load())

  return (
    <>
      <PageHeader
        title={tr('Partycje')}
        description={tr('Dyski i partycje. Dysk z Windowsem możesz tylko oglądać, pozostałe możesz zmieniać.')}
        action={
          <Button variant="outline" onClick={load} disabled={busy}>
            <RefreshCw className={cn(busy && 'animate-spin')} /> {tr('Odśwież')}
          </Button>
        }
      />
      {error && <p className="mb-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      {!action && ops.map((t) => <TaskBanner key={t.id} task={t} />)}
      {!layouts && !error && <ProgressBar percent={-1} className="mb-4" />}
      {layouts && (
        <Section title={tr('Dyski')} count={layouts.length}>
          <div className="flex flex-col gap-4">
            {layouts.map((l) => (
              <DiskCard key={l.disk.number} layout={l} onAction={setAction} />
            ))}
          </div>
        </Section>
      )}
      {action && <ActionDialog action={action} onClose={() => setAction(null)} onChanged={load} />}
    </>
  )
}

const FS_OPTIONS: { value: PartitionFs; label: string }[] = [
  { value: 'ext4', label: 'ext4 (Linux)' },
  { value: 'btrfs', label: 'Btrfs (Linux)' },
  { value: 'xfs', label: 'XFS (Linux)' },
  { value: 'swap', label: 'swap (Linux)' },
  { value: 'ntfs', label: 'NTFS (Windows)' },
  { value: 'exfat', label: 'exFAT' },
  { value: 'fat32', label: 'FAT32' }
]

const GB = 1024 ** 3
const toGb = (b: number) => Math.floor((b / GB) * 10) / 10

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

/** Okno jednej operacji: formularz, potem dziennik i wynik. */
function ActionDialog({ action, onClose, onChanged }: { action: Action; onClose(): void; onChanged(): void }) {
  const job = useIsoJob()
  const disk = action.layout.disk
  const part = 'part' in action ? action.part : null
  // Na dyskach MBR tworze tylko partycje z systemem plikow Windows.
  const fsOptions = disk.partitionStyle === 'GPT' ? FS_OPTIONS : FS_OPTIONS.filter((o) => ['ntfs', 'exfat', 'fat32'].includes(o.value))
  const [fs, setFs] = useState<PartitionFs>(part && (part.fileSystem ?? '').toUpperCase() === 'NTFS' ? 'ntfs' : fsOptions[0].value)
  const [label, setLabel] = useState(part?.label ?? '')
  const maxCreate = action.type === 'create' ? toGb(action.free.sizeBytes) : 0
  const [sizeGb, setSizeGb] = useState(action.type === 'create' ? String(maxCreate).replace('.', ',') : '')
  const [limits, setLimits] = useState<{ min: number; max: number } | null>(null)
  const [limitError, setLimitError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState('')
  const started = job.running || job.result !== null

  useEffect(() => {
    if (action.type !== 'resize') return
    window.omnitux.disk.supportedSize(disk.number, action.part.number).then((r) => {
      if (r.ok) {
        setLimits({ min: r.min, max: r.max })
        setSizeGb(String(toGb(action.part.sizeBytes)).replace('.', ','))
      } else setLimitError(r.error)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (job.result) onChanged()
  }, [job.result]) // eslint-disable-line react-hooks/exhaustive-deps

  const gbValue = Number(sizeGb.replace(',', '.'))
  const sizeOk = Number.isFinite(gbValue) && gbValue > 0
  const labelOk = /^[\p{L}\p{N} ._-]{0,32}$/u.test(label)
  const partName = part ? `#${part.number}${part.label ? ` (${part.label})` : ''}` : ''

  let title = ''
  let description = ''
  let body: React.ReactNode = null
  let canRun = false
  let run: () => Promise<number> = async () => 0
  let danger = false
  let runLabel = ''

  if (action.type === 'clear') {
    title = disk.partitionStyle === 'RAW' ? tr('Przygotuj dysk {0}', disk.number) : tr('Wyczyść dysk {0}', disk.number)
    description = tr('Wszystkie partycje i dane na dysku „{0}” zostaną usunięte. Powstanie pusta tablica GPT.', disk.name)
    danger = true
    runLabel = tr('Wyczyść dysk')
    canRun = confirm === String(disk.number)
    run = () => window.omnitux.disk.clear(disk.number)
    body = (
      <Field label={tr('Wpisz numer dysku ({0}), żeby potwierdzić', disk.number)}>
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value.trim())} inputMode="numeric" autoFocus />
      </Field>
    )
  } else if (action.type === 'create') {
    title = tr('Nowa partycja na dysku {0}', disk.number)
    description = tr('Wolne miejsce: {0}', formatBytes(action.free.sizeBytes))
    runLabel = tr('Utwórz')
    canRun = sizeOk && gbValue <= maxCreate + 0.05 && labelOk
    run = () => window.omnitux.disk.create(disk.number, gbValue >= maxCreate ? null : Math.round(gbValue * GB), fs, label)
    body = (
      <div className="grid gap-4">
        <Field label={tr('Rozmiar (GB)')} hint={tr('Najwięcej {0} GB', String(maxCreate).replace('.', ','))}>
          <Input value={sizeGb} onChange={(e) => setSizeGb(e.target.value.replace(/[^0-9.,]/g, ''))} inputMode="decimal" />
        </Field>
        <Field label={tr('System plików')}>
          <Select value={fs} onChange={(v) => setFs(v as PartitionFs)} options={fsOptions} />
        </Field>
        <Field label={tr('Etykieta')} hint={labelOk ? undefined : tr('Do 32 znaków: litery, cyfry, spacja, „.”, „-”, „_”.')}>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={tr('np. Dane')} />
        </Field>
      </div>
    )
  } else if (action.type === 'format') {
    title = tr('Formatuj partycję {0}', partName)
    description = tr('Wszystkie dane na tej partycji zostaną usunięte.')
    danger = true
    runLabel = tr('Formatuj')
    canRun = labelOk
    run = () => window.omnitux.disk.format(disk.number, action.part.number, fs, label)
    body = (
      <div className="grid gap-4">
        <Field label={tr('System plików')}>
          <Select value={fs} onChange={(v) => setFs(v as PartitionFs)} options={fsOptions} />
        </Field>
        <Field label={tr('Etykieta')} hint={labelOk ? undefined : tr('Do 32 znaków: litery, cyfry, spacja, „.”, „-”, „_”.')}>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} />
        </Field>
      </div>
    )
  } else if (action.type === 'resize') {
    title = tr('Zmień rozmiar partycji {0}', partName)
    description = tr('Dane zostają. Mimo to zrób kopię ważnych plików.')
    runLabel = tr('Zmień rozmiar')
    const minGb = limits ? Math.ceil((limits.min / GB) * 10) / 10 : 0
    const maxGb = limits ? toGb(limits.max) : 0
    canRun = !!limits && sizeOk && gbValue >= minGb && gbValue <= maxGb + 0.05
    run = () => window.omnitux.disk.resize(disk.number, action.part.number, Math.round(gbValue * GB))
    body = limitError ? (
      <p className="text-sm text-destructive">{limitError}</p>
    ) : !limits ? (
      <p className="text-sm text-muted-foreground">{tr('Sprawdzam możliwe rozmiary…')}</p>
    ) : (
      <Field label={tr('Nowy rozmiar (GB)')} hint={tr('Od {0} do {1} GB', String(minGb).replace('.', ','), String(maxGb).replace('.', ','))}>
        <Input value={sizeGb} onChange={(e) => setSizeGb(e.target.value.replace(/[^0-9.,]/g, ''))} inputMode="decimal" autoFocus />
      </Field>
    )
  } else {
    title = tr('Usuń partycję {0}', partName)
    description = tr('Partycja i wszystkie dane na niej zostaną usunięte. Tego nie da się cofnąć.')
    danger = true
    runLabel = tr('Usuń')
    canRun = true
    run = () => window.omnitux.disk.remove(disk.number, action.part.number)
  }

  return (
    <Dialog
      open
      onClose={() => !job.running && onClose()}
      title={title}
      description={description}
      footer={
        started ? (
          <Button disabled={job.running} onClick={onClose}>
            {job.running ? tr('Trwa…') : tr('Zamknij')}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              {tr('Anuluj')}
            </Button>
            <Button variant={danger ? 'destructive' : 'default'} disabled={!canRun} onClick={() => job.start(run)}>
              {runLabel}
            </Button>
          </>
        )
      }
    >
      {started ? (
        <div className="grid gap-3">
          {job.running && (
            <div>
              <p className="mb-2 text-xs text-muted-foreground">{tr('Trwa. Tej operacji nie da się przerwać w połowie.')}</p>
              <ProgressBar percent={-1} />
            </div>
          )}
          {job.result && !job.result.ok && <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{job.result.error}</div>}
          {job.result?.ok && <div className="rounded-lg bg-chart-3/30 p-3 text-sm">{tr('Gotowe.')}</div>}
          <LogView text={job.output} running={job.running} />
        </div>
      ) : (
        body
      )}
    </Dialog>
  )
}
