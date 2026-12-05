import { useEffect, useState } from 'react'
import { CircleCheck, Download, ExternalLink, FolderOpen, LoaderCircle, ShieldCheck, SquareTerminal, X } from 'lucide-react'
import type { DistroCatalogEntry, DistroFamily, IsoFile } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { LogView } from './Packages'
import { useIsoJob } from './Wsl'
import { Section, TaskBanner } from '@/components/layout'
import { useTask } from '@/lib/tasks'
import { tr } from '@/lib/i18n'
import { familyLabel, familyTone } from '@/lib/family'

const FOLDER_KEY = 'omnitux.download.folder'
const selectCls = 'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

function readFolder() {
  try {
    return localStorage.getItem(FOLDER_KEY) ?? ''
  } catch {
    return ''
  }
}

const size = (b: number) => (b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(0) + ' MB').replace('.', ',')

/** Pobieranie popularnych dystrybucji z oficjalnych serwerow, z kontrola SHA-256. */
export function DownloadPage({ onUse }: { onUse(f: IsoFile): void }) {
  const [list, setList] = useState<DistroCatalogEntry[]>([])
  const [fam, setFam] = useState<DistroFamily | 'all'>('all')
  const families = [...new Set(list.map((d) => d.family))]
  const [variants, setVariants] = useState<Record<string, string>>({})
  const [folder, setFolder] = useState(readFolder)
  const [current, setCurrent] = useState<{ id: string; variant: string; job: number | null } | null>(null)
  const job = useIsoJob()

  useEffect(() => {
    window.omnitux.distros.catalog().then(setList)
  }, [])
  useEffect(() => {
    try {
      if (folder) localStorage.setItem(FOLDER_KEY, folder)
    } catch {
      /* brak localStorage */
    }
  }, [folder])

  const pickFolder = async () => {
    const p = await window.omnitux.pickFolder()
    if (p) setFolder(p)
  }

  const start = async (d: DistroCatalogEntry) => {
    let dir = folder
    if (!dir) {
      dir = (await window.omnitux.pickFolder()) ?? ''
      if (!dir) return
      setFolder(dir)
    }
    const variant = variants[d.id] ?? d.variants[0].id
    setCurrent({ id: d.id, variant, job: null })
    await job.start(async () => {
      const id = await window.omnitux.distros.download(d.id, variant, dir)
      setCurrent({ id: d.id, variant, job: id })
      return id
    })
  }

  const busy = job.running
  const res = job.result
  const task = useTask(current?.job)
  const active = current ? list.find((d) => d.id === current.id) : undefined

  return (
    <>
      <PageHeader title={tr('Pobierz dystrybucję')} description={tr('Najnowsze obrazy live z oficjalnych serwerów. Każdy plik jest sprawdzany sumą SHA-256 z serwera dystrybucji.')} />

      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-2.5 text-sm">
        <FolderOpen className="size-4 text-muted-foreground" />
        <span className="text-muted-foreground">{tr('Zapisz w:')}</span>
        <span className={cn('min-w-0 flex-1 truncate font-mono text-xs', !folder && 'text-muted-foreground')}>{folder || tr('nie wybrano')}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={pickFolder}>
          {tr('Zmień')}
        </Button>
      </div>

      {current && active && task && job.running && <TaskBanner task={task} />}
      {current && active && !job.running && res && (
        <div className={cn('mb-6 rounded-2xl border px-4 py-3', res.ok ? 'border-primary/25 bg-primary/[0.06]' : 'border-destructive/30 bg-destructive/5')}>
          <div className="flex flex-wrap items-center gap-2">
            {res.ok ? <CircleCheck className="size-4 text-primary" /> : <X className="size-4 text-destructive" />}
            <span className="text-sm font-medium">{active.name}</span>
            <Badge>{active.variants.find((v) => v.id === current.variant)?.label}</Badge>
            {res.ok && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <ShieldCheck className="size-3.5" />
                {tr('Suma SHA-256 się zgadza.')}
              </span>
            )}
            <span className="flex-1" />
            {res.ok && res.path && (
              <Button
                size="sm"
                onClick={() => {
                  const path = res.path!
                  onUse({ path, name: path.split(/[\\/]/).pop() ?? path, sizeBytes: job.progress?.total ?? 0 })
                }}
              >
                <SquareTerminal />
                {tr('Zainstaluj w WSL')}
              </Button>
            )}
          </div>
          {!res.ok && <p className="mt-2 text-xs whitespace-pre-wrap text-destructive">{res.error}</p>}
          <details className="mt-2 text-xs">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{tr('Szczegóły')}</summary>
            <div className="mt-2">
              <LogView text={job.output} running={job.running} />
            </div>
          </details>
        </div>
      )}

      <Section title={tr('Dystrybucje')} count={list.length}>
      {families.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {(['all', ...families] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFam(f)}
              className={cn(
                'flex h-9 items-center gap-2 rounded-pill border px-4 text-[13px] transition-colors',
                fam === f ? 'border-primary bg-primary text-primary-foreground' : 'border-input hover:bg-card'
              )}
            >
              {f !== 'all' && <span className="size-2.5 rounded-full" style={{ background: familyTone(f) }} />}
              {f === 'all' ? tr('Wszystkie') : familyLabel(f)}
              <span className="font-mono text-[11px] opacity-60">{f === 'all' ? list.length : list.filter((d) => d.family === f).length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {list.filter((d) => fam === 'all' || d.family === fam).map((d) => (
          <Card key={d.id} className="flex flex-col gap-3 border p-4">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full font-mono text-sm text-[#1d1d1b]" style={{ background: familyTone(d.family) }}>
                {d.name.replace(/[^A-Za-z]/g, '').slice(0, 2)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{d.name}</h3>
                  <Badge tone="neutral">{familyLabel(d.family)}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{d.description}</p>
              </div>
              <button className="text-muted-foreground hover:text-foreground" title={tr('Strona projektu')} onClick={() => window.omnitux.openExternal(d.home)}>
                <ExternalLink className="size-3.5" />
              </button>
            </div>
            <div className="mt-auto flex items-center gap-2">
              {d.variants.length > 1 ? (
                <select className={selectCls} disabled={busy} value={variants[d.id] ?? d.variants[0].id} onChange={(e) => setVariants((v) => ({ ...v, [d.id]: e.target.value }))}>
                  {d.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs text-muted-foreground">{d.variants[0].label}</span>
              )}
              <span className="flex-1" />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => start(d)}>
                {busy && current?.id === d.id ? <LoaderCircle className="animate-spin" /> : <Download />}
                {tr('Pobierz')}
              </Button>
            </div>
          </Card>
        ))}
      </div>
      </Section>
    </>
  )
}
