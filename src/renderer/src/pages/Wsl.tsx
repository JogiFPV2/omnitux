import { useEffect, useMemo, useState } from 'react'
import { usePageShown } from '@/lib/page'
import { CircleAlert, CircleCheck, Circle, Disc3, FolderOpen, Info, LoaderCircle, PackagePlus, Play, SquareTerminal, X } from 'lucide-react'
import type { IsoFile, IsoInfo, StepState, SystemInfo } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { FormSection, ProgressFooter, Section, TaskBanner } from '@/components/layout'
import { useTask, useTaskList } from '@/lib/tasks'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { cn, formatBytes } from '@/lib/utils'
import { useToast } from '@/components/ui/toast'
import { LogView } from './Packages'
import { BulkPicker, BulkProgress, buildPlans, useBulkItems, useBulkRun } from './Bulk'
import { Dialog } from '@/components/ui/dialog'
import { guessFamilyFromName } from './distro'
import { tr } from '@/lib/i18n'
import { familyLabel } from '@/lib/family'

/** Pole wyboru ISO (bez karty; strona sama wklada je w sekcje). */
export function IsoPicker({ iso, onPick, status, disabled }: { iso: IsoFile | null; onPick(f: IsoFile): void; status?: React.ReactNode; disabled?: boolean }) {
  const guess = iso ? guessFamilyFromName(iso.name) : null
  return (
    <div>
      <div className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-2.5">
        <Disc3 className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          {iso ? (
            <>
              <p className="truncate text-sm font-medium">{iso.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {formatBytes(iso.sizeBytes)} · {iso.path}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{tr('Nie wybrano pliku')}</p>
          )}
        </div>
        <Button variant="outline" size="sm" disabled={disabled} onClick={async () => { const f = await window.omnitux.pickIso(); if (f) onPick(f) }}>
          <FolderOpen />
          {iso ? tr('Zmień') : tr('Wybierz ISO')}
        </Button>
      </div>
      {iso && status}
      {iso && !status && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          {guess ? <Badge tone="primary">{guess.label}</Badge> : <Badge tone="warning">{tr('Nie rozpoznano')}</Badge>}
          <span>{tr('rozpoznane po nazwie pliku, dokładne wykrywanie z zawartości ISO dojdzie wkrótce')}</span>
        </div>
      )}
    </div>
  )
}

export function AccountFields() {
  const [user, setUser] = useState('')
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={tr('Nazwa użytkownika')} hint={tr('Małe litery, cyfry, „-” i „_”.')}>
        <Input value={user} onChange={(e) => setUser(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder={tr('np. pawel')} />
      </Field>
      <Field label={tr('Nazwa komputera (hostname)')}>
        <Input placeholder="omnitux" />
      </Field>
      <Field label={tr('Hasło')}>
        <Input type="password" placeholder="••••••••" />
      </Field>
      <Field label={tr('Powtórz hasło')}>
        <Input type="password" placeholder="••••••••" />
      </Field>
    </div>
  )
}

const STEPS = [tr('Pomocnik i odczyt ISO'), tr('Rozpakowanie systemu z ISO'), tr('Import do WSL'), tr('Konto, systemd i nazwa komputera'), tr('Sprzątanie i pierwszy start')]
const NAME_RE = /^[A-Za-z0-9._-]+$/
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/

/** Sledzi jedno zadanie w tle: dziennik, kroki, postep i wynik. */
export function useIsoJob() {
  const [id, setId] = useState<number | null>(null)
  // Numer ostatniego zadania zostaje po zakonczeniu (centrum zadan jeszcze chwile je pokazuje).
  const [lastId, setLastId] = useState<number | null>(null)
  const [output, setOutput] = useState('')
  const [steps, setSteps] = useState<Record<number, StepState>>({})
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<{ ok: true; info?: IsoInfo; path?: string } | { ok: false; error: string } | null>(null)
  useEffect(() => {
    if (id === null) return
    const offs = [
      window.omnitux.gui.onJobOutput((j, c) => j === id && setOutput((o) => (o + c).slice(-100000))),
      window.omnitux.packages.onStep((j, i, st) => j === id && setSteps((s) => ({ ...s, [i]: st }))),
      window.omnitux.iso.onProgress((j, done, total) => j === id && setProgress({ done, total })),
      window.omnitux.iso.onDone((j, res) => {
        if (j !== id) return
        setResult(res)
        setId(null)
      })
    ]
    return () => offs.forEach((off) => off())
  }, [id])
  const start = async (run: () => Promise<number>) => {
    setOutput('')
    setSteps({})
    setProgress(null)
    setResult(null)
    try {
      const j = await run()
      setId(j)
      setLastId(j)
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e) })
    }
  }
  return { running: id !== null, id, lastId, output, steps, progress, result, start, reset: () => {
    setResult(null)
    setOutput('')
    setSteps({})
    setProgress(null)
  } }
}

function StepIcon({ state }: { state?: StepState }) {
  if (state === 'running') return <LoaderCircle className="size-4 animate-spin text-primary" />
  if (state === 'ok') return <CircleCheck className="size-4 text-emerald-500" />
  if (state === 'error') return <CircleAlert className="size-4 text-destructive" />
  if (state === 'skipped') return <X className="size-4 text-muted-foreground" />
  return <Circle className="size-4 text-muted-foreground/50" />
}

const gb = (kb: number) => (kb / 1048576).toFixed(1).replace('.', ',') + ' GB'

function suggestName(info: IsoInfo) {
  const base = (info.id || 'linux') + (info.version ? '-' + info.version : '')
  return base.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'linux'
}

export function WslPage({ system, initialIso, onIsoTaken }: { system: SystemInfo | null; initialIso?: IsoFile | null; onIsoTaken?(): void }) {
  const toast = useToast()
  const [iso, setIso] = useState<IsoFile | null>(null)
  const [info, setInfo] = useState<IsoInfo | null>(null)
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  const [user, setUser] = useState('')
  const [host, setHost] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [systemd, setSystemd] = useState(true)
  const [makeDefault, setMakeDefault] = useState(false)
  const [showDetectLog, setShowDetectLog] = useState(false)
  const detect = useIsoJob()
  const inst = useIsoJob()
  const bulkItems = useBulkItems()
  const bulk = useBulkRun()
  const [picking, setPicking] = useState(false)
  const [bulkPhase, setBulkPhase] = useState<'idle' | 'check' | 'run' | 'error'>('idle')
  const [bulkError, setBulkError] = useState('')
  // Nazwa ostatnio zainstalowanej dystrybucji: formularz czyscimy, a baner zostaje.
  const [installed, setInstalled] = useState('')

  // Po wyborze ISO od razu czytamy, jaki system zawiera.
  const pick = (f: IsoFile) => {
    setIso(f)
    setInfo(null)
    setInstalled('')
    detect.start(() => window.omnitux.iso.detect(f.path))
  }
  // ISO przekazane ze strony pobierania.
  useEffect(() => {
    if (initialIso) {
      pick(initialIso)
      onIsoTaken?.()
    }
  }, [initialIso]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const r = detect.result
    if (r?.ok && r.info) {
      setInfo(r.info)
      setName((n) => n || suggestName(r.info!))
      setHost((h) => h || (r.info!.id || 'linux').replace(/[^A-Za-z0-9-]/g, '').slice(0, 30) || 'linux')
    }
  }, [detect.result])

  // Nazwy istniejacych dystrybucji: ta sama nazwa skonczylaby sie bledem wsl --import dopiero po rozpakowaniu.
  const [taken, setTaken] = useState<string[]>([])
  const loadTaken = () => void window.omnitux.wsl.list().then((r) => r.ok && setTaken(r.distros.map((d) => d.name.toLowerCase())))
  useEffect(loadTaken, [])
  usePageShown('wsl', loadTaken)
  const folder = parent && name ? `${parent.replace(/[\\/]+$/, '')}\\${name}` : ''
  const problems = useMemo(() => {
    const p: string[] = []
    if (!info) p.push(tr('Wybierz ISO i poczekaj na odczyt.'))
    if (!NAME_RE.test(name)) p.push(tr('Nazwa dystrybucji: litery, cyfry, „.”, „-”, „_”.'))
    else if (!inst.running && taken.includes(name.toLowerCase())) p.push(tr('Taka nazwa już istnieje.'))
    if (!parent) p.push(tr('Wybierz folder instalacji.'))
    if (!USER_RE.test(user)) p.push(tr('Podaj nazwę użytkownika.'))
    if (!HOST_RE.test(host)) p.push(tr('Podaj nazwę komputera.'))
    if (!pass) p.push(tr('Podaj hasło.'))
    else if (pass !== pass2) p.push(tr('Hasła się różnią.'))
    else if (pass.includes(':')) p.push(tr('Hasło nie może zawierać dwukropka.'))
    return p
  }, [info, name, parent, user, host, pass, pass2, taken, inst.running])

  const install = () =>
    inst.start(() => window.omnitux.iso.install({ iso: iso!.path, name, folder, user, password: pass, hostname: host, systemd, makeDefault }))

  useEffect(() => {
    if (!inst.result?.ok) return
    toast.push('success', tr('Zainstalowano {0}', name))
    setInstalled(name)
    loadTaken()
    // Czysty formularz, zeby od razu mozna bylo zainstalowac kolejna dystrybucje.
    // Folder nadrzedny i systemd zostaja, bo zwykle sa takie same.
    setIso(null)
    setInfo(null)
    setName('')
    setUser('')
    setHost('')
    setPass('')
    setPass2('')
    setMakeDefault(false)
    setShowLog(false)
    detect.reset()
    inst.reset()
    // Po utworzeniu dystrybucji od razu doinstalowujemy wybrane pakiety (z aktualizacja tych, ktore juz sa).
    const chosen = bulkItems.chosen
    if (!chosen.length) return
    setBulkPhase('check')
    ;(async () => {
      const r = await window.omnitux.bulk.check([name], chosen)
      if (!r.ok || r.results[0]?.error) {
        setBulkPhase('error')
        setBulkError(r.ok ? r.results[0].error ?? '' : r.error)
        return
      }
      const all = Object.fromEntries(r.results.map((x) => [x.distro, Object.fromEntries(chosen.map((i) => [i.id, true]))]))
      const plans = buildPlans(r.results, chosen, all)
      if (!plans.length) {
        setBulkPhase('idle')
        return
      }
      setBulkPhase('run')
      if (!(await bulk.start(plans))) setBulkPhase('error')
    })()
  }, [inst.result]) // eslint-disable-line react-hooks/exhaustive-deps

  const busy = detect.running || inst.running
  const started = inst.running || inst.result !== null

  const status = detect.running ? (
    <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
      <LoaderCircle className="size-3.5 animate-spin" />
      {detect.output.trim().split('\n').pop() || tr('Czytam ISO…')}
    </div>
  ) : detect.result && !detect.result.ok ? (
    <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs whitespace-pre-wrap text-destructive">{detect.result.error}</div>
  ) : info ? (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Badge tone="success">{info.name}</Badge>
      <Badge tone="primary">{info.family === 'other' ? tr('inna rodzina') : tr('rodzina {0}', familyLabel(info.family))}</Badge>
      <span>{tr('ok.')}{' '}{gb(info.sizeKb)}{' '}{tr('po rozpakowaniu')}</span>
      <span>·</span>
      <span className="font-mono">{info.layers.join(' + ')}</span>
    </div>
  ) : undefined

  const task = useTask(inst.lastId)
  // Instalacja rozpoczeta wczesniej (np. przed przejsciem na inna strone).
  const other = useTaskList((t) => t.kind === 'iso-install' && t.id !== inst.lastId)
  const [showLog, setShowLog] = useState(false)

  return (
    <>
      <PageHeader title={tr('Instalacja w WSL')} description={tr('Zamień obraz ISO (wersja live) w dystrybucję WSL z gotowym kontem użytkownika.')} />
      {system && !system.wsl.installed && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          <Info className="mt-0.5 size-4 shrink-0" />
          {tr('WSL nie jest zainstalowany albo jest za stary. Uruchom w terminalu „wsl --install” lub „wsl --update”.')}
        </div>
      )}
      {other.map((t) => (
        <TaskBanner key={t.id} task={t} />
      ))}
      <div className="border-t">
        <FormSection done={!!info} n={1} title={tr('Obraz ISO')} description={tr('Plik ISO z wersją live dystrybucji Linuxa.')}>
          <IsoPicker iso={iso} disabled={busy || started} onPick={(f) => !busy && pick(f)} status={status} />
          {iso && (detect.output || detect.result) && (
            <div className="mt-2 text-xs">
              <button className="text-muted-foreground hover:text-foreground" onClick={() => setShowDetectLog((v) => !v)}>
                {showDetectLog ? tr('Ukryj szczegóły') : tr('Pokaż szczegóły odczytu')}
              </button>
              {showDetectLog && (
                <div className="mt-2">
                  <LogView text={detect.output} running={detect.running} />
                </div>
              )}
            </div>
          )}
        </FormSection>
        <FormSection done={NAME_RE.test(name) && !!parent} n={2} title={tr('Dystrybucja')} description={tr('Nazwa w WSL i folder na dysk wirtualny (ext4.vhdx).')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr('Nazwa dystrybucji w WSL')}>
              <Input value={name} disabled={started} onChange={(e) => setName(e.target.value.replace(/[^A-Za-z0-9._-]/g, ''))} placeholder={tr('np. Debian-KDE')} />
            </Field>
            <Field label={tr('Folder nadrzędny')} hint={folder ? tr('Dysk trafi do {0}', folder) : tr('Np. C:\\WSL. Wewnątrz powstanie folder z nazwą dystrybucji.')}>
              <div className="flex gap-2">
                <Input value={parent} readOnly placeholder="C:\WSL" />
                <Button variant="outline" size="icon" title={tr('Wybierz folder')} disabled={started} onClick={async () => { const p = await window.omnitux.pickFolder(); if (p) setParent(p) }}>
                  <FolderOpen />
                </Button>
              </div>
            </Field>
          </div>
        </FormSection>
        <FormSection done={USER_RE.test(user) && HOST_RE.test(host) && !!pass && pass === pass2} n={3} title={tr('Konto i ustawienia')} description={tr('Hasło jest potrzebne do sudo. Aplikacja go nie zapisuje.')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr('Nazwa użytkownika')} hint={tr('Małe litery, cyfry, „-” i „_”.')}>
              <Input value={user} disabled={started} onChange={(e) => setUser(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder={tr('np. pawel')} />
            </Field>
            <Field label={tr('Nazwa komputera (hostname)')}>
              <Input value={host} disabled={started} onChange={(e) => setHost(e.target.value.replace(/[^A-Za-z0-9-]/g, ''))} placeholder="omnitux" />
            </Field>
            <Field label={tr('Hasło')}>
              <Input type="password" value={pass} disabled={started} onChange={(e) => setPass(e.target.value)} placeholder="••••••••" />
            </Field>
            <Field label={tr('Powtórz hasło')}>
              <Input type="password" value={pass2} disabled={started} onChange={(e) => setPass2(e.target.value)} placeholder="••••••••" />
            </Field>
          </div>
          <div className="mt-4 grid border-t pt-1 sm:grid-cols-2 sm:divide-x">
            <label className="flex items-center gap-3 py-2.5 sm:pr-4">
              <span className="flex-1 text-sm">{tr('Włącz systemd')}<span className="block text-xs text-muted-foreground">{tr('Usługi działają jak w zwykłym Linuxie.')}</span></span>
              <Switch checked={systemd} disabled={started} onChange={setSystemd} />
            </label>
            <label className="flex items-center gap-3 py-2.5 sm:pl-4">
              <span className="flex-1 text-sm">{tr('Ustaw jako domyślną')}<span className="block text-xs text-muted-foreground">{tr('Polecenie „wsl” uruchomi tę dystrybucję.')}</span></span>
              <Switch checked={makeDefault} disabled={started} onChange={setMakeDefault} />
            </label>
          </div>
        </FormSection>
        <FormSection n={4} last title={tr('Pakiety po instalacji')} description={tr('Zaznaczone programy zostaną doinstalowane od razu po utworzeniu dystrybucji.')}>
          <div className="flex flex-wrap items-center gap-1.5">
            {bulkItems.chosen.map((i) => (
              <Badge key={i.id} className="px-2.5 py-1 text-xs">{i.name}</Badge>
            ))}
            <Button variant="ghost" size="sm" disabled={started} onClick={() => setPicking(true)}>
              <PackagePlus />
              {bulkItems.chosen.length ? tr('Zmień wybór ({0})', bulkItems.chosen.length) : tr('Wybierz pakiety')}
            </Button>
          </div>
        </FormSection>
      </div>
      <Dialog
        open={picking}
        onClose={() => setPicking(false)}
        className="max-h-[90vh] max-w-4xl overflow-y-auto"
        title={tr('Pakiety po instalacji')}
        footer={<Button onClick={() => setPicking(false)}>{tr('Gotowe ({0})', bulkItems.chosen.length)}</Button>}
      >
        <BulkPicker items={bulkItems} />
      </Dialog>

      {installed && !started && (
        <Section title={tr('Gotowe')}>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <CircleCheck className="size-4 text-emerald-500" />
            <span className="mr-auto">{tr('Zainstalowano {0}', installed)}. {tr('Formularz jest pusty, możesz zainstalować kolejną dystrybucję.')}</span>
            <Button variant="outline" size="sm" onClick={() => window.omnitux.wsl.openTerminal(installed)}>
              <SquareTerminal />
              {tr('Otwórz terminal')}{' '}{installed}
            </Button>
            <Button variant="ghost" size="icon" title={tr('Zamknij')} onClick={() => setInstalled('')}>
              <X />
            </Button>
          </div>
        </Section>
      )}
      {started && (
        <Section
          title={tr('Instalacja')}
          action={
            <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowLog((v) => !v)}>
              {showLog ? tr('Ukryj dziennik') : tr('Pokaż dziennik')}
            </button>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((label, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <StepIcon state={inst.steps[i]} />
                <span className={cn(!inst.steps[i] && 'text-muted-foreground')}>{label}</span>
              </div>
            ))}
          </div>
          {inst.result && !inst.result.ok && <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm whitespace-pre-wrap text-destructive">{inst.result.error}</div>}
          {(showLog || (inst.result && !inst.result.ok)) && (
            <div className="mt-4">
              <LogView text={inst.output} running={inst.running} />
            </div>
          )}
        </Section>
      )}
      {bulkPhase !== 'idle' && (
        <Section title={tr('Doinstalowanie pakietów')}>
          {bulkPhase === 'check' ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {tr('Sprawdzam, co już jest zainstalowane, i odświeżam listy pakietów…')}
            </div>
          ) : bulkPhase === 'error' ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm whitespace-pre-wrap text-destructive">{bulkError || bulk.error}</div>
          ) : (
            <BulkProgress run={bulk} />
          )}
        </Section>
      )}

      {inst.running && task ? (
        <ProgressFooter task={task} />
      ) : (
        <div className="sticky bottom-0 z-10 -mx-8 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-8 py-3 backdrop-blur">
          {!started && problems.length > 0 && info && <span className="mr-auto text-xs text-muted-foreground">{problems[0]}</span>}
          {inst.result && !inst.result.ok ? (
            <Button variant="outline" onClick={() => inst.reset()}>
              {tr('Popraw i spróbuj ponownie')}
            </Button>
          ) : (
            <Button disabled={busy || problems.length > 0 || other.some((t) => t.state === 'running')} onClick={install}>
              {inst.running ? <LoaderCircle className="animate-spin" /> : <Play />}
              {inst.running ? tr('Instaluję…') : tr('Zainstaluj')}
            </Button>
          )}
        </div>
      )}
    </>
  )
}
