import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpCircle, CircleCheck, CloudDownload, CircleX, FileDown, FileUp, LoaderCircle, MapPin, MinusCircle, Package, Play, RefreshCw, Search, TerminalSquare, Trash2 } from 'lucide-react'
import type { PackageInfo, PackageSource, StepState } from '../../../shared/types'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input, Textarea } from '@/components/ui/input'
import { Segmented, Switch } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'
import { JobBanner } from '@/components/layout'

const SOURCE_LABEL: Record<PackageSource, string> = {
  apt: tr('System (apt)'),
  pacman: tr('System (pacman)'),
  npm: 'npm -g',
  pip: 'pip',
  pipx: 'pipx',
  cargo: 'cargo',
  npx: 'cache npx'
}

/** Nasluchuje wyjscia zadania (instalacja, usuwanie, komendy) z procesu glownego. */
export function useJob(onFinish?: (ok: boolean) => void) {
  const [jobId, setJobId] = useState<number | null>(null)
  const [lastId, setLastId] = useState<number | null>(null)
  const [output, setOutput] = useState('')
  const [steps, setSteps] = useState<Record<number, StepState>>({})
  const finishRef = useRef(onFinish)
  finishRef.current = onFinish
  useEffect(() => {
    if (jobId === null) return
    const offOut = window.omnitux.gui.onJobOutput((id, chunk) => id === jobId && setOutput((o) => (o + chunk).slice(-100000)))
    const offStep = window.omnitux.packages.onStep((id, i, st) => id === jobId && setSteps((s) => ({ ...s, [i]: st })))
    const offDone = window.omnitux.gui.onJobDone((id, res) => {
      if (id !== jobId) return
      setJobId(null)
      finishRef.current?.(res.ok)
    })
    return () => {
      offOut()
      offStep()
      offDone()
    }
  }, [jobId])
  const start = async (run: () => Promise<number>) => {
    setOutput('')
    setSteps({})
    const j = await run()
    setJobId(j)
    setLastId(j)
  }
  // lastId zostaje po zakonczeniu, zeby karta zadania mogla pokazac wynik.
  return { running: jobId !== null, id: lastId, output, steps, start }
}

export function LogView({ text, running }: { text: string; running: boolean }) {
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    ref.current?.scrollTo(0, ref.current.scrollHeight)
  }, [text])
  return (
    <pre ref={ref} className="h-56 overflow-auto rounded-lg border bg-background p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
      {text || (running ? tr('Start…') : tr('Tu pojawi się wynik.'))}
    </pre>
  )
}

// ---------- Zainstalowane ----------

function Installed({ distro }: { distro: string }) {
  const toast = useToast()
  const api = window.omnitux.packages
  const [sources, setSources] = useState<PackageSource[] | null>(null)
  const [source, setSource] = useState<PackageSource | null>(null)
  const [packages, setPackages] = useState<PackageInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [details, setDetails] = useState<{ pkg: PackageInfo; text: string | null } | null>(null)
  const [removing, setRemoving] = useState<PackageInfo | null>(null)
  const [updates, setUpdates] = useState<Record<string, string> | null>(null)
  const [checking, setChecking] = useState(false)
  const [onlyUpdates, setOnlyUpdates] = useState(false)
  const lastOp = useRef<'remove' | 'update'>('remove')
  const job = useJob((ok) => {
    const upd = lastOp.current === 'update'
    toast.push(ok ? 'success' : 'error', ok ? (upd ? tr('Zaktualizowano') : tr('Usunięto pakiet')) : upd ? tr('Część aktualizacji się nie udała, zobacz dziennik') : tr('Usuwanie nie powiodło się, zobacz dziennik'))
    if (source) load(source)
  })

  useEffect(() => {
    api.sources(distro).then((r) => {
      if (!r.ok) return setError(r.error)
      setSources(r.sources)
      setSource(r.sources.find((s) => s !== 'apt' && s !== 'pacman') ?? r.sources[0] ?? null)
    })
  }, [api, distro])

  const load = useCallback(
    async (s: PackageSource) => {
      setPackages(null)
      setError(null)
      setUpdates(null)
      const r = await api.list(distro, s)
      if (r.ok) setPackages(r.packages)
      else setError(r.error)
      if (r.ok) checkUpdates(s, false)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, distro]
  )

  /** Sprawdza nowsze wersje. refresh=true odswieza tez indeks pakietow (apt update), co trwa dluzej. */
  const checkUpdates = async (s: PackageSource, refresh: boolean) => {
    if (s === 'npx') return setUpdates({})
    setChecking(true)
    const r = await api.outdated(distro, s, refresh)
    setChecking(false)
    if (r.ok) setUpdates(r.updates)
    else if (refresh) toast.push('error', r.error, 9000)
  }

  const runUpdate = async (names: string[]) => {
    lastOp.current = 'update'
    try {
      await job.start(() => api.update(distro, source!, names))
    } catch (e) {
      toast.push('error', e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => {
    if (source) load(source)
  }, [source, load])

  const showDetails = async (pkg: PackageInfo) => {
    setDetails({ pkg, text: null })
    const r = await api.details(distro, source!, pkg.name)
    setDetails({ pkg, text: r.ok ? r.text : r.error })
  }

  const filtered = packages?.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()) && (!onlyUpdates || updates?.[p.name])) ?? []
  const updatable = packages?.filter((p) => updates?.[p.name]).map((p) => p.name) ?? []

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {sources && sources.length > 0 && <Segmented<PackageSource> value={source ?? sources[0]} onChange={(v) => setSource(v)} options={sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} />}
        <div className="relative min-w-48 flex-1">
          <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Szukaj pakietu')} className="pl-9" />
        </div>
        <Button variant="ghost" size="icon" title={tr('Odśwież')} onClick={() => source && load(source)}>
          <RefreshCw />
        </Button>
        {source !== 'npx' && (
          <Button variant="outline" size="sm" disabled={checking || !packages} onClick={() => source && checkUpdates(source, true)} title={tr('Pobiera aktualną listę wersji z internetu')}>
            {checking ? <LoaderCircle className="animate-spin" /> : <CloudDownload />}
            {tr('Sprawdź aktualizacje')}
          </Button>
        )}
      </div>
      {sources?.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{tr('Nie znaleziono żadnego menedżera pakietów.')}</p>}
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm whitespace-pre-wrap text-destructive">{error}</p>}
      <div className="overflow-hidden rounded-xl border bg-card">
        {!packages && !error && sources?.length !== 0 && <div className="m-4 h-24 animate-pulse rounded-lg bg-muted" />}
        {packages && (
          <div className="border-b px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <div className="flex items-center gap-2">
              <span className="flex-1">
                {tr('{0} z {1}', filtered.length, packages.length)} {source === 'apt' || source === 'pacman' ? tr('· tylko instalowane ręcznie') : ''}
                {checking && tr(' · sprawdzam aktualizacje…')}
              </span>
              {updatable.length > 0 && (
                <>
                  <button className={cn('rounded px-1.5 py-0.5 normal-case tracking-normal', onlyUpdates ? 'bg-primary/15 text-primary' : 'hover:text-foreground')} onClick={() => setOnlyUpdates((v) => !v)}>
                    {updatable.length}{' '}{tr('do aktualizacji')}
                  </button>
                  <Button size="sm" className="h-6 px-2 text-[11px] normal-case tracking-normal" disabled={job.running} onClick={() => runUpdate(updatable)}>
                    <ArrowUpCircle />
                    {tr('Aktualizuj wszystkie')}
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
        <div className="max-h-[calc(100vh-330px)] overflow-y-auto">
          {packages?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">{tr('Brak pakietów')}</p>}
          {filtered.map((p) => (
            <div key={p.name + p.location} className="group flex items-center gap-3 px-4 py-1.5 text-[13px] hover:bg-accent/50">
              <Package className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="w-36 truncate text-right font-mono text-xs text-muted-foreground" title={p.version}>{p.version}</span>
              {updates?.[p.name] ? (
                <Button variant="outline" size="sm" className="h-7 border-primary/40 text-primary" disabled={job.running} title={tr('Nowa wersja {0}', updates[p.name])} onClick={() => runUpdate([p.name])}>
                  <ArrowUpCircle />
                  <span className="max-w-24 truncate font-mono">{updates[p.name]}</span>
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" className="h-7 opacity-60 group-hover:opacity-100" onClick={() => showDetails(p)}>
                <MapPin />
                {tr('Gdzie')}
              </Button>
              <Button variant="ghost" size="icon" className="size-7 opacity-60 group-hover:opacity-100 hover:text-destructive" title={tr('Usuń')} disabled={job.running} onClick={() => setRemoving(p)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      </div>
      {(job.running || job.output) && (
        <div className="mt-3">
          <JobBanner id={job.id} className="mb-3" />
          <p className="mb-1.5 text-xs text-muted-foreground">{tr('Dziennik ostatniej operacji')}</p>
          <LogView text={job.output} running={job.running} />
        </div>
      )}

      <Dialog open={!!details} onClose={() => setDetails(null)} title={tr('Gdzie: {0}', details?.pkg.name ?? '')} description={details?.pkg.location ?? undefined}>
        <pre className="mb-5 max-h-80 overflow-auto rounded-lg border bg-background p-3 font-mono text-[11px] whitespace-pre-wrap select-text">{details?.text ?? tr('Sprawdzam…')}</pre>
      </Dialog>
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={tr('Usunąć {0}?', removing?.name)}
        description={source === 'apt' || source === 'pacman' ? tr('To pakiet systemowy. Usunięcie może zepsuć programy, które z niego korzystają.') : tr('Pakiet zostanie odinstalowany z dystrybucji.')}
        footer={
          <>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              {tr('Anuluj')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const p = removing!
                setRemoving(null)
                lastOp.current = 'remove'
                job.start(() => api.remove(distro, source!, p.name, p.location))
              }}
            >
              {tr('Usuń')}
            </Button>
          </>
        }
      />
    </>
  )
}

// ---------- Komendy ----------

const STORAGE = (d: string) => `omnitux.commands.${d}`

function Commands({ distro }: { distro: string }) {
  const toast = useToast()
  const api = window.omnitux.packages
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(STORAGE(distro)) ?? ''
    } catch {
      return ''
    }
  })
  const [stopOnError, setStopOnError] = useState(true)
  const [ran, setRan] = useState<string[]>([])
  const job = useJob((ok) => toast.push(ok ? 'success' : 'error', ok ? tr('Wszystkie komendy wykonane') : tr('Część komend zakończyła się błędem'), 8000))

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE(distro), text)
    } catch {
      /* nie krytyczne */
    }
  }, [distro, text])

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={async () => { const t = await api.openTxt(); if (t !== null) setText(t) }}>
            <FileUp />
            {tr('Wczytaj .txt')}
          </Button>
          <Button variant="outline" size="sm" disabled={!text.trim()} onClick={() => api.saveTxt(text, `komendy-${distro}.txt`).then((ok) => ok && toast.push('success', tr('Zapisano plik')))}>
            <FileDown />
            {tr('Zapisz .txt')}
          </Button>
          <div className="flex-1" />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            {tr('Zatrzymaj przy błędzie')}
            <Switch checked={stopOnError} onChange={setStopOnError} />
          </label>
        </div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-72 flex-1"
          placeholder={tr('# Jedna komenda w wierszu. Wiersze z # są pomijane.\nsudo apt-get install -y htop\nnpm install -g typescript\npipx install httpie')}
          spellCheck={false}
        />
        <p className="text-xs text-muted-foreground">{tr('Komendy z „sudo” na początku idą jako root (bez pytania o hasło). Pozostałe jako Twój użytkownik. Dodawaj „-y” do apt, bo nie da się nic wpisać w trakcie.')}</p>
        <Button
          size="lg"
          disabled={job.running || lines.length === 0}
          onClick={() => {
            setRan(lines)
            job.start(() => api.runCommands(distro, text, stopOnError))
          }}
        >
          {job.running ? <LoaderCircle className="animate-spin" /> : <Play />}
          {job.running ? tr('Trwa wykonywanie…') : tr('Uruchom komendy: {0}', lines.length)}
        </Button>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <JobBanner id={job.id} className="mb-0" />
        <div className="max-h-48 overflow-y-auto rounded-lg border bg-card">
          {ran.length === 0 && <p className="p-4 text-sm text-muted-foreground">{tr('Tu zobaczysz postęp każdej komendy.')}</p>}
          {ran.map((l, i) => {
            const st = job.steps[i]
            return (
              <div key={i} className="flex items-center gap-2 border-b px-3 py-1.5 text-xs last:border-0">
                {st === 'running' ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-primary" /> : st === 'ok' ? <CircleCheck className="size-3.5 shrink-0 text-emerald-500" /> : st === 'error' ? <CircleX className="size-3.5 shrink-0 text-destructive" /> : st === 'skipped' ? <MinusCircle className="size-3.5 shrink-0 text-muted-foreground" /> : <span className="size-3.5 shrink-0 rounded-full border" />}
                <span className={cn('truncate font-mono', st === 'skipped' && 'text-muted-foreground line-through')}>{l}</span>
              </div>
            )
          })}
        </div>
        <LogView text={job.output} running={job.running} />
      </div>
    </div>
  )
}

export function PackagesView({ distro, onBack }: { distro: string; onBack(): void }) {
  const [tab, setTab] = useState<'installed' | 'commands'>('installed')
  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <Button variant="ghost" size="icon" title={tr('Wróć do listy')} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{tr('Pakiety ·')}{' '}{distro}</h1>
          <p className="text-sm text-muted-foreground">{tr('Zainstalowane programy i instalacja z listy komend.')}</p>
        </div>
        <Segmented<'installed' | 'commands'>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'installed', label: tr('Zainstalowane'), icon: <Package /> },
            { value: 'commands', label: tr('Komendy'), icon: <TerminalSquare /> }
          ]}
        />
      </div>
      {tab === 'installed' ? <Installed distro={distro} /> : <Commands distro={distro} />}
    </>
  )
}
