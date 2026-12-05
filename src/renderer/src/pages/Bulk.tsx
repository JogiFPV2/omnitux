import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePageShown } from '@/lib/page'
import { ArrowLeft, ArrowRight, Ban, Check as CheckIcon, CircleCheck, CircleX, Gauge, Link2, LoaderCircle, Minus, PackagePlus, Plus, RefreshCw, Search, SquareTerminal, Trash2 } from 'lucide-react'
import type { BulkCheckResult, BulkItem, BulkPlan, BulkState, BulkStatus, WslDistro } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { BULK_CATALOG, BULK_GROUPS, customItem } from '@/lib/bulk-catalog'
import { cn, formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'
import { LogView } from './Packages'

const SEL_KEY = 'omnitux.bulk.selected'

function loadSel(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(SEL_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Lista wbudowana + wlasne pozycje (zapisane w folderze aplikacji) + zapamietany wybor. */
export function useBulkItems() {
  const [custom, setCustom] = useState<BulkItem[]>([])
  const [selected, setSelectedRaw] = useState<string[]>(loadSel)
  useEffect(() => {
    window.omnitux.bulk.loadCustom().then(setCustom).catch(() => setCustom([]))
  }, [])
  const setSelected = useCallback((f: (s: string[]) => string[]) => {
    setSelectedRaw((s) => {
      const n = f(s)
      try {
        localStorage.setItem(SEL_KEY, JSON.stringify(n))
      } catch {
        /* brak localStorage */
      }
      return n
    })
  }, [])
  const all = useMemo(() => [...BULK_CATALOG, ...custom], [custom])
  const chosen = useMemo(() => all.filter((i) => selected.includes(i.id)), [all, selected])
  const saveCustom = async (list: BulkItem[]) => {
    await window.omnitux.bulk.saveCustom(list)
    setCustom(list)
  }
  return { all, custom, selected, setSelected, chosen, saveCustom }
}

function Check({ checked, partial, onChange, disabled }: { checked: boolean; partial?: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={partial ? 'mixed' : checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onChange(!checked)
      }}
      className={cn(
        'flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-40',
        checked || partial ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card'
      )}
    >
      {partial ? <Minus className="size-3" strokeWidth={3} /> : checked ? <CheckIcon className="size-3" strokeWidth={3} /> : null}
    </button>
  )
}

/** Krok 1: pogrupowana lista z wyszukiwaniem i wlasnymi pozycjami. */
export function BulkPicker({ items }: { items: ReturnType<typeof useBulkItems> }) {
  const toast = useToast()
  const { all, custom, selected, setSelected, saveCustom } = items
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [checkCmd, setCheckCmd] = useState('')
  const q = query.trim().toLowerCase()
  const visible = q ? all.filter((i) => `${i.name} ${i.desc ?? ''} ${i.debian ?? ''} ${i.arch ?? ''} ${i.npm ?? ''}`.toLowerCase().includes(q)) : all
  const toggle = (ids: string[], on: boolean) => setSelected((s) => (on ? [...new Set([...s, ...ids])] : s.filter((x) => !ids.includes(x))))
  const isLink = /^https?:\/\//i.test(value.trim())

  const add = async () => {
    try {
      const it = customItem(name, value, checkCmd)
      await saveCustom([...custom, it])
      toggle([it.id], true)
      setAdding(false)
      setName('')
      setValue('')
      setCheckCmd('')
    } catch (e) {
      toast.push('error', e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Szukaj pakietu lub aplikacji')} className="pl-10" />
        </div>
        <Button variant="outline" onClick={() => setAdding(true)}>
          <Plus />
          {tr('Dodaj własny')}
        </Button>
        {selected.length > 0 && (
          <Button variant="ghost" onClick={() => setSelected(() => [])}>
            {tr('Odznacz wszystko')}
          </Button>
        )}
      </div>
      <div className="columns-1 gap-4 md:columns-2">
        {BULK_GROUPS.map((g) => {
          const list = visible.filter((i) => i.group === g.id)
          if (!list.length && !(g.id === 'mine' && !q)) return null
          const ids = list.map((i) => i.id)
          const n = ids.filter((id) => selected.includes(id)).length
          return (
            <Card key={g.id} className="mb-4 break-inside-avoid">
              <div className="flex items-center gap-3 px-4 pt-4 pb-2">
                <Check checked={n > 0 && n === ids.length} partial={n > 0 && n < ids.length} disabled={!ids.length} onChange={(v) => toggle(ids, v)} />
                <h3 className="flex-1 text-sm font-medium">{g.label}</h3>
                {n > 0 && <span className="text-xs text-muted-foreground tabular-nums">{tr('{0} z {1}', n, ids.length)}</span>}
              </div>
              <div className="px-2 pb-2">
                {list.map((i) => (
                  <label key={i.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent/50">
                    <Check checked={selected.includes(i.id)} onChange={(v) => toggle([i.id], v)} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{i.name}</span>
                      {i.desc && <span className="block truncate text-[11px] text-muted-foreground">{i.desc}</span>}
                    </span>
                    {i.custom && (
                      <button
                        className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                        title={tr('Usuń z listy')}
                        onClick={(e) => {
                          e.preventDefault()
                          toggle([i.id], false)
                          saveCustom(custom.filter((c) => c.id !== i.id))
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </label>
                ))}
                {g.id === 'mine' && !list.length && (
                  <button onClick={() => setAdding(true)} className="w-full rounded-lg border border-dashed px-3 py-3 text-left text-xs text-muted-foreground hover:bg-accent/50">
                    {tr('Dodaj komendę albo link do pliku. Pozycja zostanie na liście na stałe.')}
                  </button>
                )}
              </div>
            </Card>
          )
        })}
      </div>

      <Dialog
        open={adding}
        onClose={() => setAdding(false)}
        className="max-w-lg"
        title={tr('Własna pozycja')}
        description={tr('Wpisz komendę albo wklej link do pliku. Trafi do grupy „Moje”.')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAdding(false)}>
              {tr('Anuluj')}
            </Button>
            <Button disabled={!value.trim()} onClick={add}>
              <Plus />
              {tr('Dodaj do listy')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <Field label={tr('Nazwa')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('np. Mój program')} />
          </Field>
          <Field
            label={tr('Komenda lub link')}
            hint={
              isLink
                ? tr('Link: .deb i .pkg.tar.zst instaluje menedżer pakietów, .sh zostanie uruchomiony, .AppImage trafi do ~/Applications, inne pliki do ~/Downloads.')
                : tr('Komenda bash. Jeśli zawiera „sudo”, cała uruchomi się jako root.')
            }
          >
            <div className="relative">
              {isLink ? <Link2 className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" /> : <SquareTerminal className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />}
              <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="sudo apt install -y htop" className="pl-10 font-mono text-xs" />
            </div>
          </Field>
          <Field label={tr('Nazwa programu do sprawdzenia (opcjonalnie)')} hint={tr('Jeśli ten program już jest, pozycja będzie oznaczona jako zainstalowana.')}>
            <Input value={checkCmd} onChange={(e) => setCheckCmd(e.target.value)} placeholder="htop" className="font-mono text-xs" />
          </Field>
        </div>
      </Dialog>
    </div>
  )
}

/** Krok 2: wybor jednej lub kilku dystrybucji. */
function DistroPicker({ chosen, setChosen }: { chosen: string[]; setChosen(f: (s: string[]) => string[]): void }) {
  const [list, setList] = useState<WslDistro[] | null>(null)
  const [error, setError] = useState('')
  const load = () => window.omnitux.wsl.list().then((r) => (r.ok ? setList(r.distros) : setError(r.error)))
  useEffect(() => void load(), [])
  // Lista dystrybucji mogla sie zmienic w innej zakladce (np. nowa instalacja).
  usePageShown('bulk', load)
  if (error) return <p className="text-sm text-destructive">{error}</p>
  if (!list) return <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
  if (!list.length) return <p className="text-sm text-muted-foreground">{tr('Nie ma jeszcze żadnej dystrybucji WSL.')}</p>
  return (
    <Card>
      <div className="p-2">
        {list.map((d) => (
          <label key={d.name} className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-accent/50">
            <Check checked={chosen.includes(d.name)} onChange={(v) => setChosen((s) => (v ? [...s, d.name] : s.filter((x) => x !== d.name)))} />
            <span className="flex-1 text-sm">{d.name}</span>
            {d.isDefault && <Badge tone="primary">{tr('domyślna')}</Badge>}
            <Badge tone={d.running ? 'success' : 'neutral'}>{d.running ? tr('działa') : tr('zatrzymana')}</Badge>
            <span className="font-mono text-[11px] text-muted-foreground">WSL{d.version}</span>
          </label>
        ))}
      </div>
    </Card>
  )
}

const STATUS: Record<BulkStatus, { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' }> = {
  missing: { label: tr('do instalacji'), tone: 'primary' },
  installed: { label: tr('aktualne'), tone: 'success' },
  update: { label: tr('jest aktualizacja'), tone: 'warning' },
  present: { label: tr('zainstalowane'), tone: 'success' },
  unavailable: { label: tr('niedostępne'), tone: 'neutral' }
}

/** Decyzja o aktualizacji: dystrybucja -> id pozycji -> aktualizowac? */
export type UpdateChoice = Record<string, Record<string, boolean>>

export function defaultChoice(results: BulkCheckResult[]): UpdateChoice {
  const c: UpdateChoice = {}
  for (const r of results) {
    c[r.distro] = {}
    for (const [id, s] of Object.entries(r.items)) if (s.status === 'update' || s.status === 'present') c[r.distro][id] = s.status === 'update'
  }
  return c
}

export function buildPlans(results: BulkCheckResult[], items: BulkItem[], choice: UpdateChoice): BulkPlan[] {
  return results
    .filter((r) => !r.error)
    .map((r) => ({
      distro: r.distro,
      items: items.flatMap((item): BulkPlan['items'] => {
        const s = r.items[item.id]?.status
        if (s === 'missing') return [{ item, action: 'install' }]
        if ((s === 'update' || s === 'present') && choice[r.distro]?.[item.id]) return [{ item, action: 'update' }]
        return []
      })
    }))
    .filter((p) => p.items.length)
}

/** Krok 3: wynik sprawdzenia i decyzja o aktualizacjach dla kazdej pozycji. */
function CheckView({ results, items, choice, setChoice }: { results: BulkCheckResult[]; items: BulkItem[]; choice: UpdateChoice; setChoice(f: (c: UpdateChoice) => UpdateChoice): void }) {
  const setAll = (v: boolean) =>
    setChoice((c) => {
      const n: UpdateChoice = {}
      for (const [d, m] of Object.entries(c)) n[d] = Object.fromEntries(Object.keys(m).map((k) => [k, v]))
      return n
    })
  const anyUpdatable = results.some((r) => Object.values(r.items).some((s) => s.status === 'update' || s.status === 'present'))
  return (
    <div className="grid gap-4">
      {anyUpdatable && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border px-4 py-3">
          <span className="flex-1 text-xs text-muted-foreground">{tr('Część pozycji już jest. Zdecyduj przy każdej, czy ją zaktualizować, albo użyj przycisków.')}</span>
          <Button size="sm" variant="outline" onClick={() => setAll(true)}>
            <RefreshCw />
            {tr('Aktualizuj wszystkie')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAll(false)}>
            {tr('Pomiń aktualizacje')}
          </Button>
        </div>
      )}
      {results.map((r) => (
        <Card key={r.distro}>
          <CardHeader title={r.distro} description={r.error ? undefined : r.family ? tr('rodzina {0}', r.family === 'debian' ? 'Debian / Ubuntu' : 'Arch') : tr('Nieobsługiwany menedżer pakietów')} />
          <CardBody>
            {r.error ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs whitespace-pre-wrap text-destructive">{r.error}</div>
            ) : (
              <div className="divide-y rounded-lg border">
                {items.map((i) => {
                  const s = r.items[i.id]
                  if (!s) return null
                  const st = STATUS[s.status]
                  const can = s.status === 'update' || s.status === 'present'
                  return (
                    <div key={i.id} className={cn('flex items-center gap-3 px-3 py-2', s.status === 'unavailable' && 'opacity-55')}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px]">{i.name}</span>
                        <span className="block truncate font-mono text-[11px] text-muted-foreground">
                          {s.status === 'update' ? `${s.version} → ${s.latest}` : s.note ?? s.version ?? ''}
                        </span>
                      </span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {can && (
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          {s.status === 'present' ? tr('zainstaluj ponownie') : tr('aktualizuj')}
                          <Switch checked={!!choice[r.distro]?.[i.id]} onChange={(v) => setChoice((c) => ({ ...c, [r.distro]: { ...c[r.distro], [i.id]: v } }))} />
                        </label>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </CardBody>
        </Card>
      ))}
    </div>
  )
}

/** Stan biezacej masowej instalacji (zdarzenia z procesu glownego). */
export function useBulkRun() {
  const [state, setState] = useState<BulkState | null>(null)
  const [job, setJob] = useState<number | null>(null)
  const [error, setError] = useState('')
  useEffect(() => window.omnitux.bulk.onState((s) => setState((cur) => (job === null || s.job === job ? s : cur))), [job])
  const start = async (plans: BulkPlan[]) => {
    setError('')
    setState(null)
    const r = await window.omnitux.bulk.run(plans)
    if (r.ok) setJob(r.job)
    else setError(r.error)
    return r.ok
  }
  const cancel = () => job !== null && window.omnitux.bulk.cancel(job)
  return { state, error, running: !!state?.running || (job !== null && !state), start, cancel, reset: () => { setJob(null); setState(null) } }
}

function Bar({ value, tone = 'primary', thin }: { value: number; tone?: 'primary' | 'danger' | 'muted'; thin?: boolean }) {
  const indet = value < 0
  return (
    <div className={cn('relative overflow-hidden rounded-full bg-muted', thin ? 'h-1' : 'h-2')}>
      <div
        className={cn('h-full rounded-full transition-[width] duration-300', tone === 'danger' ? 'bg-destructive' : tone === 'muted' ? 'bg-muted-foreground/40' : 'bg-primary', indet && 'animate-[omnitux-indet_1.2s_ease-in-out_infinite] absolute w-1/3')}
        style={indet ? undefined : { width: `${Math.max(0, Math.min(100, value))}%` }}
      />
    </div>
  )
}

/** Krok 4: postep calosci i kazdej pozycji, predkosc pobierania, anulowanie. */
export function BulkProgress({ run }: { run: ReturnType<typeof useBulkRun> }) {
  const [showLog, setShowLog] = useState(false)
  const s = run.state
  if (run.error) return <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{run.error}</div>
  if (!s) return <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
  const all = s.distros.flatMap((d) => d.items)
  const done = all.filter((i) => i.state === 'done').length
  const failed = all.filter((i) => i.state === 'failed').length
  return (
    <div className="grid gap-4">
      <Card>
        <CardBody className="grid gap-3 pt-5">
          <div className="flex items-baseline gap-3">
            <span className="font-mono text-3xl tabular-nums">{Math.floor(s.overall)}%</span>
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
              {s.running ? s.phase : s.cancelled ? tr('Anulowano') : failed ? tr('Zakończono z błędami: {0} z {1}', failed, all.length) : tr('Gotowe')}
            </span>
            {s.running && (
              <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground tabular-nums" title={tr('Prędkość pobierania')}>
                <Gauge className="size-3.5" />
                {formatBytes(s.speed)}/s
              </span>
            )}
            {s.running && (
              <Button size="sm" variant="outline" onClick={run.cancel}>
                <Ban />
                {tr('Anuluj')}
              </Button>
            )}
          </div>
          <Bar value={s.overall} />
          <span className="text-xs text-muted-foreground tabular-nums">{tr('Ukończono {0} z {1}', done, all.length)}</span>
        </CardBody>
      </Card>
      {s.distros.map((d) => (
        <Card key={d.name}>
          <CardHeader title={d.name} />
          <CardBody className="grid gap-1">
            {d.items.map((i) => (
              <div key={i.id} className="grid grid-cols-[1.25rem_minmax(0,11rem)_1fr_3rem] items-center gap-3 py-1">
                {i.state === 'done' ? (
                  <CircleCheck className="size-4 text-emerald-500" />
                ) : i.state === 'failed' ? (
                  <CircleX className="size-4 text-destructive" />
                ) : i.state === 'running' ? (
                  <LoaderCircle className="size-4 animate-spin text-primary" />
                ) : i.state === 'cancelled' ? (
                  <Ban className="size-4 text-muted-foreground" />
                ) : (
                  <span className="mx-auto size-1.5 rounded-full bg-muted-foreground/40" />
                )}
                <span className="truncate text-[13px]" title={i.error}>
                  {i.name}
                  {i.action === 'update' && <span className="ml-1.5 text-[11px] text-muted-foreground">{tr('aktualizacja')}</span>}
                </span>
                <div className="min-w-0">
                  <Bar thin value={i.state === 'queued' || i.state === 'cancelled' ? 0 : i.percent} tone={i.state === 'failed' ? 'danger' : 'primary'} />
                  {i.error && <span className="mt-0.5 block truncate text-[11px] text-destructive">{i.error}</span>}
                </div>
                <span className="text-right font-mono text-[11px] text-muted-foreground tabular-nums">{i.state === 'running' && i.percent < 0 ? '…' : i.state === 'queued' ? '' : `${Math.max(0, i.percent)}%`}</span>
              </div>
            ))}
          </CardBody>
        </Card>
      ))}
      <div className="text-xs">
        <button className="text-muted-foreground hover:text-foreground" onClick={() => setShowLog((v) => !v)}>
          {showLog ? tr('Ukryj szczegóły') : tr('Pokaż szczegóły')}
        </button>
        {showLog && (
          <div className="mt-2">
            <LogView text={s.log} running={s.running} />
          </div>
        )}
      </div>
    </div>
  )
}

type Step = 'pick' | 'distros' | 'check' | 'run'

export function BulkPage({ initialDistro }: { initialDistro?: string | null }) {
  const items = useBulkItems()
  const [step, setStep] = useState<Step>('pick')
  const [distros, setDistros] = useState<string[]>(initialDistro ? [initialDistro] : [])
  const [results, setResults] = useState<BulkCheckResult[] | null>(null)
  const [checkError, setCheckError] = useState('')
  const [choice, setChoice] = useState<UpdateChoice>({})
  const run = useBulkRun()

  useEffect(() => {
    if (initialDistro) setDistros([initialDistro])
  }, [initialDistro])

  const check = async () => {
    setStep('check')
    setResults(null)
    setCheckError('')
    const r = await window.omnitux.bulk.check(distros, items.chosen)
    if (r.ok) {
      setResults(r.results)
      setChoice(defaultChoice(r.results))
    } else setCheckError(r.error)
  }
  const plans = results ? buildPlans(results, items.chosen, choice) : []
  const planCount = plans.reduce((n, p) => n + p.items.length, 0)
  const updates = plans.reduce((n, p) => n + p.items.filter((i) => i.action === 'update').length, 0)

  const STEPS: { id: Step; label: string }[] = [
    { id: 'pick', label: tr('Pakiety') },
    { id: 'distros', label: tr('Dystrybucje') },
    { id: 'check', label: tr('Sprawdzenie') },
    { id: 'run', label: tr('Instalacja') }
  ]
  const idx = STEPS.findIndex((s) => s.id === step)

  return (
    <>
      <PageHeader title={tr('Zestawy pakietów')} description={tr('Zaznacz programy, wybierz dystrybucje i zainstaluj wszystko naraz.')} />
      <ol className="mb-6 flex flex-wrap items-center gap-2 text-xs">
        {STEPS.map((s, i) => (
          <li key={s.id} className="flex items-center gap-2">
            <span className={cn('flex size-6 items-center justify-center rounded-full font-mono', i < idx ? 'bg-primary/15 text-primary' : i === idx ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{i + 1}</span>
            <span className={cn(i === idx ? 'text-foreground' : 'text-muted-foreground')}>{s.label}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
          </li>
        ))}
      </ol>

      {step === 'pick' && <BulkPicker items={items} />}
      {step === 'distros' && <DistroPicker chosen={distros} setChosen={setDistros} />}
      {step === 'check' &&
        (checkError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{checkError}</div>
        ) : !results ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {tr('Sprawdzam, co już jest zainstalowane, i odświeżam listy pakietów…')}
          </div>
        ) : (
          <CheckView results={results} items={items.chosen} choice={choice} setChoice={setChoice} />
        ))}
      {step === 'run' && <BulkProgress run={run} />}

      <div className="sticky bottom-0 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-background/90 py-4 backdrop-blur">
        {step === 'pick' && (
          <>
            <span className="flex-1 text-xs text-muted-foreground">{tr('Zaznaczono: {0}', items.chosen.length)}</span>
            <Button disabled={!items.chosen.length} onClick={() => setStep('distros')}>
              {tr('Dalej')}
              <ArrowRight />
            </Button>
          </>
        )}
        {step === 'distros' && (
          <>
            <Button variant="ghost" onClick={() => setStep('pick')}>
              <ArrowLeft />
              {tr('Wstecz')}
            </Button>
            <span className="flex-1" />
            <Button disabled={!distros.length} onClick={check}>
              {tr('Sprawdź')}
              <ArrowRight />
            </Button>
          </>
        )}
        {step === 'check' && (
          <>
            <Button variant="ghost" onClick={() => setStep('distros')}>
              <ArrowLeft />
              {tr('Wstecz')}
            </Button>
            <span className="flex-1 text-xs text-muted-foreground">{results && (planCount ? tr('Do instalacji: {0}, w tym aktualizacji: {1}', planCount - updates, updates) : tr('Wszystko jest już zainstalowane.'))}</span>
            <Button
              disabled={!planCount}
              onClick={async () => {
                if (await run.start(plans)) setStep('run')
              }}
            >
              <PackagePlus />
              {tr('Zainstaluj ({0})', planCount)}
            </Button>
          </>
        )}
        {step === 'run' && !run.running && (
          <Button
            variant="outline"
            onClick={() => {
              run.reset()
              setStep('pick')
            }}
          >
            {tr('Nowa instalacja')}
          </Button>
        )}
      </div>
    </>
  )
}
