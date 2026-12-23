import { useEffect, useMemo, useState } from 'react'
import { usePageShown } from '@/lib/page'
import { CircleAlert, CircleCheck, Circle, Disc3, FolderOpen, ListPlus, LoaderCircle, PackagePlus, Play, RotateCcw, Save, SquareTerminal, Trash2, X } from 'lucide-react'
import type { DesktopEnv, IsoFile, IsoInfo, StepState } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { FormSection, Section, TaskBanner } from '@/components/layout'
import { clock, useTask, useTaskList } from '@/lib/tasks'
import { ReadinessPanel, useReadiness } from '@/components/WslReadiness'
import { isActive, useInstallQueue, type QueueItem } from '@/lib/install-queue'
import { BUILTIN_PROFILES, loadProfiles, saveProfiles, type InstallProfile } from '@/lib/profiles'
import { errText, freeName, subFolder, usePrefs } from '@/lib/prefs'
import { DESKTOPS, DesktopOptions } from './DesktopSection'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { cn, formatBytes } from '@/lib/utils'
import { useToast } from '@/components/ui/toast'
import { LogView } from './Packages'
import { BulkPicker, BulkProgress, useBulkItems } from './Bulk'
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
  if (state === 'ok') return <CircleCheck className="size-4 shrink-0 text-emerald-500" />
  if (state === 'error') return <CircleAlert className="size-4 shrink-0 text-destructive" />
  if (state === 'skipped') return <X className="size-4 text-muted-foreground" />
  return <Circle className="size-4 shrink-0 text-muted-foreground/50" />
}

const gb = (kb: number) => (kb / 1048576).toFixed(1).replace('.', ',') + ' GB'

function suggestName(info: IsoInfo) {
  const base = (info.id || 'linux') + (info.version ? '-' + info.version : '')
  return base.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'linux'
}

const STATE_TEXT: Record<QueueItem['state'], string> = {
  waiting: tr('czeka'),
  installing: tr('instaluję system'),
  packages: tr('instaluję pakiety'),
  desktop: tr('instaluję pulpit'),
  done: tr('gotowe'),
  failed: tr('błąd'),
  cancelled: tr('anulowano')
}

/** Jedna pozycja kolejki: postep, kroki z czasem, dziennik i akcje. */
function QueueRow({ q, onRemove, onRetry }: { q: QueueItem; onRemove(): void; onRetry(): void }) {
  const [showLog, setShowLog] = useState(false)
  const task = useTask(q.job)
  const active = isActive(q.state)
  const total = q.timings.reduce((a, b) => a + (b || 0), 0)
  const log = q.output || task
  return (
    <div className="border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-3">
        <StepIcon state={active ? 'running' : q.state === 'done' ? 'ok' : q.state === 'failed' ? 'error' : q.state === 'cancelled' ? 'skipped' : undefined} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{q.options.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[STATE_TEXT[q.state], q.isoName, total > 0 && tr('system w {0}', clock(total))].filter(Boolean).join(' · ')}
          </p>
        </div>
        {log && (
          <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowLog((v) => !v)}>
            {showLog ? tr('Ukryj dziennik') : tr('Pokaż dziennik')}
          </button>
        )}
        {q.state === 'done' && (
          <Button variant="outline" size="sm" onClick={() => window.omnitux.wsl.openTerminal(q.options.name)}>
            <SquareTerminal />
            {tr('Otwórz terminal')}
          </Button>
        )}
        {(q.state === 'failed' || q.state === 'cancelled') && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw />
            {tr('Spróbuj ponownie')}
          </Button>
        )}
        {!active && (
          <Button variant="ghost" size="icon" className="size-8" title={tr('Usuń z listy')} onClick={onRemove}>
            <X />
          </Button>
        )}
      </div>
      {q.state === 'installing' && task && <TaskBanner task={task} className="mt-3 mb-0" />}
      {(q.state === 'installing' || q.timings.length > 0) && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((label, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              <StepIcon state={q.steps[i]} />
              <span className={cn('min-w-0', !q.steps[i] && 'text-muted-foreground')}>
                {label}
                {q.timings[i] >= 1000 && <span className="ml-1 text-muted-foreground tabular-nums">{clock(q.timings[i])}</span>}
              </span>
            </div>
          ))}
        </div>
      )}
      {q.state === 'packages' && (
        <div className="mt-3">
          {q.bulk ? (
            <BulkProgress run={{ state: q.bulk, error: '', running: q.bulk.running, cancel: () => window.omnitux.bulk.cancel(q.bulk!.job), start: async () => false, reset: () => {} }} />
          ) : (
            <p className="text-xs text-muted-foreground">{tr('Sprawdzam, co już jest zainstalowane, i odświeżam listy pakietów…')}</p>
          )}
        </div>
      )}
      {q.error && q.state === 'failed' && <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm whitespace-pre-wrap text-destructive">{q.error}</div>}
      {q.warnings.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs whitespace-pre-wrap text-amber-700 dark:text-amber-300">
          {tr('System działa, ale nie wszystko się doinstalowało:')}
          {'\n' + q.warnings.join('\n')}
        </div>
      )}
      {showLog && (
        <div className="mt-3">
          <LogView text={q.output} running={active} />
        </div>
      )}
    </div>
  )
}

const selectCls = 'h-10 min-w-0 rounded-pill border bg-card px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

export function WslPage({ initialIso, onIsoTaken, onWslChanged }: { initialIso?: IsoFile | null; onIsoTaken?(): void; onWslChanged?(): void }) {
  const toast = useToast()
  const { prefs, update } = usePrefs()
  const { ready, refresh } = useReadiness()
  const [iso, setIso] = useState<IsoFile | null>(null)
  const [info, setInfo] = useState<IsoInfo | null>(null)
  const [name, setName] = useState('')
  // Nazwa i hostname wypelniaja sie same, dopoki uzytkownik ich nie zmieni.
  const [nameEdited, setNameEdited] = useState(false)
  const [hostEdited, setHostEdited] = useState(false)
  const [parent, setParent] = useState('')
  const [user, setUser] = useState('')
  const [host, setHost] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [systemd, setSystemd] = useState(true)
  const [makeDefault, setMakeDefault] = useState(false)
  const [desktop, setDesktop] = useState<DesktopEnv | null>(null)
  const [showDetectLog, setShowDetectLog] = useState(false)
  const [free, setFree] = useState<number | null>(null)
  const detect = useIsoJob()
  const bulkItems = useBulkItems()
  const [picking, setPicking] = useState(false)
  const [profiles, setProfiles] = useState<InstallProfile[]>(loadProfiles)
  const [profile, setProfile] = useState('')
  const [naming, setNaming] = useState<string | null>(null)

  // Nazwy istniejacych dystrybucji: ta sama nazwa skonczylaby sie bledem dopiero w trakcie instalacji.
  const [taken, setTaken] = useState<string[]>([])
  const loadTaken = () => void window.omnitux.wsl.list().then((r) => r.ok && setTaken(r.distros.map((d) => d.name)))
  useEffect(loadTaken, [])
  usePageShown('wsl', loadTaken)

  const queue = useInstallQueue((q) => {
    toast.push('success', tr('Zainstalowano {0}', q.options.name))
    loadTaken()
  })
  const used = useMemo(() => [...taken, ...queue.items.filter((q) => q.state === 'waiting' || isActive(q.state)).map((q) => q.options.name)], [taken, queue.items])

  // Domyslne wartosci z Ustawien.
  useEffect(() => {
    if (!prefs) return
    setParent((p) => p || prefs.distroFolder)
    setUser((u) => u || prefs.user)
  }, [prefs])

  // Po wyborze ISO od razu czytamy, jaki system zawiera.
  const pick = (f: IsoFile) => {
    setIso(f)
    setInfo(null)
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
    if (r?.ok && r.info) setInfo(r.info)
  }, [detect.result])
  useEffect(() => {
    if (!info) return
    if (!nameEdited) setName(freeName(suggestName(info), used))
    if (!hostEdited) setHost((info.id || 'linux').replace(/[^A-Za-z0-9-]/g, '').replace(/^-+/, '').slice(0, 30) || 'linux')
  }, [info, nameEdited, hostEdited, used])

  useEffect(() => {
    if (!parent) return setFree(null)
    let live = true
    void window.omnitux.setup.freeSpace(parent).then((n) => live && setFree(n))
    return () => {
      live = false
    }
  }, [parent, info, queue.items.length])

  const need = info ? info.sizeKb * 1024 * 1.3 : undefined
  const usesSaved = !pass && !pass2 && !!prefs?.hasPassword
  const folder = subFolder(parent, name)
  const problems = useMemo(() => {
    const p: string[] = []
    if (!info) p.push(tr('Wybierz ISO i poczekaj na odczyt.'))
    if (ready && ready.state !== 'ready') p.push(tr('Najpierw dokończ instalację WSL (na górze strony).'))
    if (!NAME_RE.test(name)) p.push(tr('Nazwa dystrybucji: litery, cyfry, „.”, „-”, „_”.'))
    else if (used.some((t) => t.toLowerCase() === name.toLowerCase())) p.push(tr('Taka nazwa już istnieje.'))
    if (!parent) p.push(tr('Wybierz folder instalacji.'))
    if (need && free !== null && need > free) p.push(tr('Za mało miejsca na wybranym dysku.'))
    if (!USER_RE.test(user) || user === 'root') p.push(tr('Podaj nazwę użytkownika.'))
    if (!HOST_RE.test(host)) p.push(tr('Podaj nazwę komputera.'))
    if (!usesSaved) {
      if (!pass) p.push(tr('Podaj hasło.'))
      else if (pass !== pass2) p.push(tr('Hasła się różnią.'))
      else if (pass.includes(':')) p.push(tr('Hasło nie może zawierać dwukropka.'))
    }
    return p
  }, [info, ready, name, parent, need, free, user, host, pass, pass2, usesSaved, used])

  const submit = () => {
    queue.add({
      options: { iso: iso!.path, name, folder, user, password: pass, savedPassword: usesSaved, hostname: host, systemd, makeDefault },
      isoName: iso!.name,
      family: info!.family,
      packages: bulkItems.chosen,
      desktop
    })
    // Czysty formularz: od razu mozna dodac kolejne ISO. Folder, konto z Ustawien, pakiety i pulpit zostaja.
    setIso(null)
    setInfo(null)
    setName('')
    setNameEdited(false)
    setHost('')
    setHostEdited(false)
    setUser(prefs?.user ?? '')
    setPass('')
    setPass2('')
    setMakeDefault(false)
    detect.reset()
    document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const allProfiles = [...BUILTIN_PROFILES, ...profiles]
  const applyProfile = (id: string) => {
    setProfile(id)
    const p = allProfiles.find((x) => x.id === id)
    if (!p) return
    bulkItems.setSelected(() => p.packages)
    setDesktop(p.desktop)
    setSystemd(p.systemd)
  }
  const saveProfile = () => {
    const n = naming?.trim()
    if (!n) return
    const p: InstallProfile = { id: `my-${Date.now()}`, name: n, packages: bulkItems.selected, desktop, systemd }
    const next = [...profiles.filter((x) => x.name !== n), p]
    setProfiles(next)
    saveProfiles(next)
    setProfile(p.id)
    setNaming(null)
  }
  const removeProfile = () => {
    const next = profiles.filter((p) => p.id !== profile)
    setProfiles(next)
    saveProfiles(next)
    setProfile('')
  }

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

  // Instalacje spoza tej kolejki (np. po odswiezeniu okna).
  const other = useTaskList((t) => t.kind === 'iso-install' && !queue.items.some((q) => q.job === t.id))

  return (
    <>
      <PageHeader title={tr('Instalacja w WSL')} description={tr('Zamień obraz ISO (wersja live) w dystrybucję WSL z gotowym kontem użytkownika.')} />
      <ReadinessPanel ready={ready} refresh={refresh} need={need} free={free} onInstalled={onWslChanged} />
      {other.map((t) => (
        <TaskBanner key={t.id} task={t} />
      ))}
      {queue.items.length > 0 && (
        <Section title={tr('Kolejka instalacji')} count={queue.items.length}>
          {queue.items.map((q) => (
            <QueueRow key={q.key} q={q} onRemove={() => queue.remove(q.key)} onRetry={() => queue.retry(q.key)} />
          ))}
        </Section>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t py-4">
        <span className="text-sm font-semibold">{tr('Profil')}</span>
        <select className={selectCls} value={profile} onChange={(e) => applyProfile(e.target.value)}>
          <option value="">{tr('Bez profilu')}</option>
          {allProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Button variant="ghost" size="sm" onClick={() => setNaming('')}>
          <Save />
          {tr('Zapisz jako profil')}
        </Button>
        {profiles.some((p) => p.id === profile) && (
          <Button variant="ghost" size="sm" onClick={removeProfile}>
            <Trash2 />
            {tr('Usuń profil')}
          </Button>
        )}
        <span className="text-xs text-muted-foreground">{tr('Profil ustawia pakiety, pulpit i systemd.')}</span>
      </div>
      <div className="border-t">
        <FormSection done={!!info} n={1} title={tr('Obraz ISO')} description={tr('Plik ISO z wersją live dystrybucji Linuxa.')}>
          <IsoPicker iso={iso} disabled={detect.running} onPick={(f) => !detect.running && pick(f)} status={status} />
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
            <Field label={tr('Nazwa dystrybucji w WSL')} hint={nameEdited ? undefined : tr('Wypełnia się sama po odczycie ISO. Możesz ją zmienić.')}>
              <Input
                value={name}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^A-Za-z0-9._-]/g, '')
                  setName(v)
                  // Wyczyszczenie pola przywraca automatyczna nazwe.
                  setNameEdited(v !== '')
                }}
                placeholder={tr('np. Debian-KDE')}
              />
            </Field>
            <Field label={tr('Folder nadrzędny')} hint={folder ? tr('Dysk trafi do {0}', folder) : tr('Np. C:\\WSL. Wewnątrz powstanie folder z nazwą dystrybucji.')}>
              <div className="flex gap-2">
                <Input value={parent} readOnly placeholder="C:\WSL" />
                <Button variant="outline" size="icon" title={tr('Wybierz folder')} onClick={async () => { const p = await window.omnitux.pickFolder(); if (p) setParent(p) }}>
                  <FolderOpen />
                </Button>
              </div>
              {parent && prefs && parent !== prefs.distroFolder && (
                <button className="self-start text-xs text-primary hover:underline" onClick={() => update({ distroFolder: parent }).catch((e) => toast.push('error', errText(e)))}>
                  {tr('Ustaw jako domyślny folder')}
                </button>
              )}
            </Field>
          </div>
        </FormSection>
        <FormSection done={USER_RE.test(user) && HOST_RE.test(host) && (usesSaved || (!!pass && pass === pass2))} n={3} title={tr('Konto i ustawienia')} description={tr('Hasło jest potrzebne do sudo. Domyślny login i hasło ustawisz w Ustawieniach.')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr('Nazwa użytkownika')} hint={tr('Małe litery, cyfry, „-” i „_”.')}>
              <Input value={user} onChange={(e) => setUser(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder={tr('np. pawel')} />
            </Field>
            <Field label={tr('Nazwa komputera (hostname)')}>
              <Input
                value={host}
                onChange={(e) => {
                  setHost(e.target.value.replace(/[^A-Za-z0-9-]/g, ''))
                  setHostEdited(true)
                }}
                placeholder="omnitux"
              />
            </Field>
            <Field label={tr('Hasło')} hint={usesSaved ? tr('Puste = hasło zapisane w Ustawieniach.') : undefined}>
              <Input type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={prefs?.hasPassword ? tr('zapisane hasło') : '••••••••'} />
            </Field>
            <Field label={tr('Powtórz hasło')}>
              <Input type="password" value={pass2} disabled={usesSaved} onChange={(e) => setPass2(e.target.value)} placeholder={prefs?.hasPassword ? '' : '••••••••'} />
            </Field>
          </div>
          <div className="mt-4 grid border-t pt-1 sm:grid-cols-2 sm:divide-x">
            <label className="flex items-center gap-3 py-2.5 sm:pr-4">
              <span className="flex-1 text-sm">{tr('Włącz systemd')}<span className="block text-xs text-muted-foreground">{tr('Usługi działają jak w zwykłym Linuxie.')}</span></span>
              <Switch checked={systemd} onChange={setSystemd} />
            </label>
            <label className="flex items-center gap-3 py-2.5 sm:pl-4">
              <span className="flex-1 text-sm">{tr('Ustaw jako domyślną')}<span className="block text-xs text-muted-foreground">{tr('Polecenie „wsl” uruchomi tę dystrybucję.')}</span></span>
              <Switch checked={makeDefault} onChange={setMakeDefault} />
            </label>
          </div>
        </FormSection>
        <FormSection n={4} last title={tr('Pakiety i pulpit po instalacji')} description={tr('Doinstalują się same od razu po utworzeniu dystrybucji.')}>
          <div className="flex flex-wrap items-center gap-1.5">
            {bulkItems.chosen.map((i) => (
              <Badge key={i.id} className="px-2.5 py-1 text-xs">{i.name}</Badge>
            ))}
            <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
              <PackagePlus />
              {bulkItems.chosen.length ? tr('Zmień wybór ({0})', bulkItems.chosen.length) : tr('Wybierz pakiety')}
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{tr('Pulpit:')}</span>
            <select className={selectCls} value={desktop ?? ''} onChange={(e) => setDesktop((e.target.value || null) as DesktopEnv | null)}>
              <option value="">{tr('Bez dodatkowego pulpitu')}</option>
              <DesktopOptions ids={DESKTOPS.map((d) => d.id)} />
            </select>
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
      <Dialog
        open={naming !== null}
        onClose={() => setNaming(null)}
        title={tr('Zapisz jako profil')}
        description={tr('Zapisze wybrane pakiety, pulpit i systemd. Hasła w profilu nie ma.')}
        footer={<Button disabled={!naming?.trim()} onClick={saveProfile}>{tr('Zapisz')}</Button>}
      >
        <Field label={tr('Nazwa profilu')}>
          <Input value={naming ?? ''} autoFocus onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveProfile()} />
        </Field>
      </Dialog>

      <div className="sticky bottom-0 z-10 -mx-8 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-8 py-3 backdrop-blur">
        {problems.length > 0 && info && <span className="mr-auto text-xs text-muted-foreground">{problems[0]}</span>}
        <Button disabled={detect.running || problems.length > 0 || other.some((t) => t.state === 'running')} onClick={submit}>
          {queue.active ? <ListPlus /> : <Play />}
          {queue.active ? tr('Dodaj do kolejki') : tr('Zainstaluj')}
        </Button>
      </div>
    </>
  )
}
