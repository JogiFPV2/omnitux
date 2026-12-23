import { useCallback, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  Play,
  Settings2,
  ArrowRightLeft,
  Copy,
  Download,
  Ellipsis,
  FolderInput,
  FolderOpen,
  FolderTree,
  Import,
  Monitor,
  MonitorOff,
  Package,
  Power,
  PowerOff,
  Puzzle,
  RefreshCw,
  Square,
  SquareTerminal,
  Star,
  Trash2, PackagePlus } from 'lucide-react'
import type { WslDistro } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Menu } from '@/components/ui/menu'
import { useToast } from '@/components/ui/toast'
import { cn, formatBytes } from '@/lib/utils'
import { FileBrowser } from './FileBrowser'
import { GuiDialog } from './GuiDialog'
import { desktopLabel, lastDesktop } from './DesktopSection'
import { ActionGroup, ActionItem, DangerRow, Frame, MiniTask, Row, Section, Stat, TaskBanner } from '@/components/layout'
import { taskPage, useTaskList } from '@/lib/tasks'
import { PackagesView } from './Packages'
import { PluginView } from './PluginView'
import { PluginSettingsDialog } from './Plugins'
import { enabledViews, PluginIcon, usePlugins } from '@/lib/plugins'
import { tr } from '@/lib/i18n'
import { subFolder, usePrefs } from '@/lib/prefs'

const NAME_RE = /^[A-Za-z0-9._-]+$/

type DialogState =
  | { kind: 'clone'; source: string }
  | { kind: 'import' }
  | { kind: 'move'; source: string; from: string | null }
  | { kind: 'delete'; name: string }
  | null

const OPEN_KEY = 'omnitux.distros.open'
function loadOpen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')
  } catch {
    return []
  }
}

type OsInfo = { prettyName: string | null; user: string | null }

function IconBtn({ title, onClick, children, tone }: { title: string; onClick(): void; children: React.ReactNode; tone?: 'primary' | 'danger' }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      title={title}
      aria-label={title}
      className={cn('size-9', tone === 'primary' && 'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground', tone === 'danger' && 'text-destructive hover:bg-destructive/10 hover:text-destructive')}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </Button>
  )
}

function DistroCard({ d, open, onToggle, onChanged, onFiles, onPackages, onGui, onDialog, onPlugin, onBulk }: { d: WslDistro; open: boolean; onToggle(): void; onChanged(): void; onFiles(): void; onPackages(): void; onGui(): void; onDialog(s: DialogState): void; onPlugin(pluginId: string, viewId: string): void; onBulk?(): void }) {
  const toast = useToast()
  const { plugins } = usePlugins()
  const pluginViews = enabledViews(plugins, 'distro')
  const wsl = window.omnitux.wsl
  const [info, setInfo] = useState<OsInfo | null>(null)
  const [starting, setStarting] = useState(false)
  const task = useTaskList((t) => t.distro === d.name)[0]
  const desk = desktopLabel(d.name)

  useEffect(() => {
    // Opis systemu czytamy tylko z dzialajacej dystrybucji, zeby nie uruchamiac jej bez potrzeby.
    if (!d.running || info) return
    wsl.osInfo(d.name).then((r) => r.ok && setInfo({ prettyName: r.prettyName, user: r.user }))
  }, [d.running, d.name, info, wsl])

  /** Dluzsze operacje widac jako zadanie w karcie, wiec bez dymka „trwa…”; tylko wynik. */
  const quiet = async (op: () => Promise<{ ok: boolean; error?: string } | null>, done: string) => {
    const r = await op()
    if (!r) return
    if (r.ok) toast.push('success', done)
    else if (r.error && r.error !== tr('Anulowano.')) toast.push('error', r.error)
    onChanged()
  }

  const start = async () => {
    setStarting(true)
    await toast.run(tr('Uruchamianie {0}…', d.name), tr('Uruchomiono {0}', d.name), () => wsl.start(d.name))
    setStarting(false)
    onChanged()
  }
  const terminal = () => toast.run(tr('Otwieranie terminala…'), tr('Otwarto terminal {0}', d.name), () => wsl.openTerminal(d.name)).then(() => setTimeout(onChanged, 2500))
  const stop = () => toast.run(tr('Zatrzymywanie {0}…', d.name), tr('Zatrzymano {0}', d.name), () => wsl.terminate(d.name)).then(onChanged)
  const stopTerminals = () => toast.run(tr('Zamykanie terminali {0}…', d.name), tr('Zamknięto terminale {0}', d.name), () => wsl.closeTerminals(d.name)).then(onChanged)
  const stopDesktop = () => toast.run(tr('Zatrzymywanie pulpitu {0}…', d.name), tr('Zatrzymano pulpit {0}', d.name), () => window.omnitux.gui.stopSession(d.name)).then(onChanged)
  const stopItems = [
    { label: tr('Zamknij terminale'), icon: <SquareTerminal />, onClick: stopTerminals },
    { label: tr('Zatrzymaj pulpit'), icon: <MonitorOff />, onClick: stopDesktop },
    { label: tr('Zatrzymaj całą dystrybucję'), icon: <Power />, onClick: stop, danger: true, separatorBefore: true }
  ]
  const desktop = async () => {
    // Gdy wybrano juz tryb i pulpit, od razu je uruchamiamy. Inaczej pokazujemy wybor.
    const pref = lastDesktop(d.name)
    if (!pref) return onGui()
    const [w, h] = pref.size === 'screen' || !pref.size ? [Math.round(window.screen.width * window.devicePixelRatio), Math.round(window.screen.height * window.devicePixelRatio)] : pref.size.split('x').map(Number)
    const res = await toast.run(tr('Otwieranie pulpitu {0}…', d.name), tr('Pulpit uruchomiony'), () => window.omnitux.gui.startDesktop(d.name, pref.mode, pref.desktop, w, h))
    if (!res.ok) onGui()
    else onChanged()
  }

  const sub = [d.diskBytes !== null && formatBytes(d.diskBytes), info?.prettyName].filter(Boolean).join(' · ')

  return (
    <div className={cn(open && 'bg-accent/20')}>
      <div className="flex min-w-0 cursor-pointer items-center gap-3 px-4 py-3 hover:bg-accent/30" onClick={onToggle}>
        <span className={cn('size-2 shrink-0 rounded-full', d.running ? 'bg-emerald-500' : 'bg-muted-foreground/40')} title={d.running ? tr('działa') : tr('zatrzymana')} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate font-medium">{d.name}</p>
            {d.isDefault && <Badge tone="primary">{tr('domyślna')}</Badge>}
          </div>
          <p className="mt-0.5 flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
            <span className="truncate">{sub || ' '}</span>
            {desk && (
              <>
                <span>·</span>
                <button className="truncate underline-offset-2 hover:text-foreground hover:underline" title={tr('Zmień albo doinstaluj pulpit')} onClick={(e) => { e.stopPropagation(); onGui() }}>
                  {desk.desktop}
                </button>
              </>
            )}
          </p>
        </div>
        {task && (
          <div className="hidden max-w-[45%] min-w-0 sm:block">
            <MiniTask task={task} />
          </div>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          {d.running ? (
            <IconBtn title={tr('Terminal')} tone="primary" onClick={terminal}>
              <SquareTerminal />
            </IconBtn>
          ) : (
            <IconBtn title={tr('Uruchom w tle')} tone="primary" onClick={start}>
              {starting ? <LoaderCircle className="animate-spin" /> : <Play />}
            </IconBtn>
          )}
          <IconBtn title={desk ? tr('Pulpit: {0}', desk.desktop) : tr('Pulpit')} onClick={desktop}>
            <Monitor />
          </IconBtn>
          <IconBtn title={tr('Pliki')} onClick={onFiles}>
            <FolderTree />
          </IconBtn>
          <IconBtn title={tr('Pakiety')} onClick={onPackages}>
            <Package />
          </IconBtn>
          {d.running && (
            <>
              <span className="mx-1 h-5 w-px bg-border" />
              <span onClick={(e) => e.stopPropagation()}>
                <Menu
                  trigger={(toggle) => (
                    <IconBtn title={tr('Zatrzymaj…')} tone="danger" onClick={toggle}>
                      <Square />
                    </IconBtn>
                  )}
                  items={stopItems}
                />
              </span>
            </>
          )}
          <span className="ml-1 flex size-7 items-center justify-center text-muted-foreground">{open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}</span>
        </div>
      </div>
      {open && (
        <div className="border-t px-4 pt-3 pb-4">
          {task && (
            <div className="mb-3 sm:hidden">
              <MiniTask task={task} />
            </div>
          )}
          <div className="grid grid-cols-2 divide-y rounded-xl border sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-6 lg:divide-x">
            <Stat value={d.diskBytes !== null ? formatBytes(d.diskBytes) : '—'} label={tr('na dysku')} />
            <Stat value={`WSL ${d.version}`} label={tr('wersja')} />
            <button className="min-w-0 text-left hover:bg-accent/40" title={tr('Zmień lub dodaj pulpit…')} onClick={onGui}>
              <Stat value={desk?.desktop ?? '—'} label={desk ? tr('pulpit · {0}', desk.mode) : tr('pulpit')} />
            </button>
            <Stat value={info?.user ?? '—'} label={tr('użytkownik')} />
            <Stat value={info?.prettyName ?? (d.running ? '…' : '—')} label={tr('system')} />
            <Stat value={<span title={d.basePath ?? ''}>{d.basePath ?? '—'}</span>} label={tr('folder')} />
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <ActionGroup title={tr('Uruchamianie')}>
              {d.running ? <ActionItem icon={<SquareTerminal />} label={tr('Terminal')} onClick={terminal} /> : <ActionItem icon={<Play />} label={tr('Uruchom w tle')} onClick={start} disabled={starting} />}
              {/* Klik w pulpit pokazuje ustawienia (zmiana, doinstalowanie); start jest osobna pozycja. */}
              {desk && <ActionItem icon={<Play />} label={tr('Uruchom pulpit')} onClick={desktop} />}
              <ActionItem icon={<Monitor />} label={tr('Pulpit')} hint={desk ? `${desk.desktop} · ${desk.mode}` : tr('wybierz')} onClick={onGui} />
              <ActionItem icon={<FolderOpen />} label={tr('Eksplorator Windows')} onClick={() => wsl.openExplorer(d.name)} />
            </ActionGroup>
            <ActionGroup title={tr('Oprogramowanie')}>
              <ActionItem icon={<Package />} label={tr('Pakiety i aktualizacje')} onClick={onPackages} />
              {onBulk && <ActionItem icon={<PackagePlus />} label={tr('Zestawy pakietów')} onClick={onBulk} />}
              {pluginViews.length > 0 && (
                <Menu
                  trigger={(toggle) => <ActionItem icon={<Puzzle />} label={tr('Pluginy')} hint={String(pluginViews.length)} onClick={toggle} />}
                  items={pluginViews.map(({ plugin, view }) => ({ label: view.title, icon: <PluginIcon name={plugin.manifest.icon} />, onClick: () => onPlugin(plugin.manifest.id, view.id) }))}
                />
              )}
            </ActionGroup>
            <ActionGroup title={tr('Dane')}>
              <ActionItem icon={<FolderTree />} label={tr('Pliki')} hint={info?.user ? `/home/${info.user}` : undefined} onClick={onFiles} />
              <ActionItem icon={<Download />} label={tr('Eksport do .tar')} disabled={!!task} onClick={() => quiet(() => wsl.exportTo(d.name), tr('Wyeksportowano {0}', d.name))} />
              <ActionItem icon={<FolderInput />} label={tr('Przenieś…')} disabled={!!task || d.version !== 2} onClick={() => onDialog({ kind: 'move', source: d.name, from: d.basePath })} />
              <ActionItem icon={<Copy />} label={tr('Klonuj…')} disabled={!!task} onClick={() => onDialog({ kind: 'clone', source: d.name })} />
            </ActionGroup>
            <ActionGroup title={tr('System')}>
              <ActionItem icon={<Star />} label={tr('Domyślna')} hint={d.isDefault ? tr('tak') : tr('ustaw')} disabled={d.isDefault} onClick={() => toast.run(tr('Ustawianie…'), tr('{0} jest teraz domyślna', d.name), () => wsl.setDefault(d.name)).then(onChanged)} />
              <ActionItem icon={<ArrowRightLeft />} label={d.version === 2 ? tr('Przełącz na WSL 1') : tr('Przełącz na WSL 2')} disabled={!!task} onClick={() => quiet(() => wsl.setVersion(d.name, d.version === 2 ? 1 : 2), tr('Wersja zmieniona'))} />
              {d.running ? (
                <>
                  <ActionItem icon={<SquareTerminal />} label={tr('Zamknij terminale')} onClick={stopTerminals} />
                  <ActionItem icon={<MonitorOff />} label={tr('Zatrzymaj pulpit')} onClick={stopDesktop} />
                  <ActionItem icon={<Power />} label={tr('Zatrzymaj całą dystrybucję')} onClick={stop} />
                </>
              ) : (
                <ActionItem icon={<Play />} label={tr('Uruchom w tle')} onClick={start} disabled={starting} />
              )}
            </ActionGroup>
          </div>
          <DangerRow text={tr('Usunięcie kasuje dysk wirtualny i wszystkie pliki tej dystrybucji.')}>
            <Button variant="outline" size="sm" className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!!task} onClick={() => onDialog({ kind: 'delete', name: d.name })}>
              <Trash2 />
              {tr('Usuń {0}…', d.name)}
            </Button>
          </DangerRow>
        </div>
      )}
    </div>
  )
}

function NewDistroDialog({ state, existing, onClose, onDone }: { state: DialogState; existing: string[]; onClose(): void; onDone(): void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  // Folder nadrzedny (z Ustawien albo wybrany); dysk trafia do podfolderu z nazwa dystrybucji.
  const [parent, setParent] = useState('')
  const [file, setFile] = useState('')
  const [confirm, setConfirm] = useState('')
  const { prefs } = usePrefs()
  useEffect(() => {
    setName(state?.kind === 'clone' ? tr('{0}-kopia', state.source) : '')
    setParent(prefs?.distroFolder ?? '')
    setFile('')
    setConfirm('')
  }, [state]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null

  const folder = subFolder(parent, state.kind === 'move' ? state.source : name)

  if (state.kind === 'delete') {
    return (
      <Dialog
        open
        onClose={onClose}
        title={tr('Usunąć {0}?', state.name)}
        description={tr('Dystrybucja i wszystkie jej pliki zostaną trwale usunięte. Tego nie da się cofnąć. Jeśli chcesz zachować dane, najpierw zrób eksport.')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {tr('Anuluj')}
            </Button>
            <Button
              variant="destructive"
              disabled={confirm !== state.name}
              onClick={async () => {
                onClose()
                await toast.run(tr('Usuwanie {0}…', state.name), tr('Usunięto {0}', state.name), () => window.omnitux.wsl.unregister(state.name))
                onDone()
              }}
            >
              {tr('Usuń na zawsze')}
            </Button>
          </>
        }
      >
        <Field label={tr('Wpisz „{0}”, aby potwierdzić', state.name)}>
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus />
        </Field>
      </Dialog>
    )
  }

  const folderField = (
    <Field label={tr('Folder nadrzędny')} hint={folder ? tr('Dysk trafi do {0}', folder) : undefined}>
      <div className="flex gap-2">
        <Input value={parent} readOnly placeholder="C:\\WSL" />
        <Button variant="outline" size="icon" title={tr('Wybierz folder')} onClick={async () => { const p = await window.omnitux.pickFolder(); if (p) setParent(p) }}>
          <FolderOpen />
        </Button>
      </div>
    </Field>
  )

  if (state.kind === 'move') {
    const same = !!state.from && folder.toLowerCase() === state.from.toLowerCase()
    return (
      <Dialog
        open
        onClose={onClose}
        title={tr('Przenieś {0}', state.source)}
        description={tr('Na czas przenoszenia zatrzymają się wszystkie działające dystrybucje. Pliki i konta zostają bez zmian. Nie da się tego przerwać w połowie.')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {tr('Anuluj')}
            </Button>
            <Button
              disabled={!folder || same}
              onClick={async () => {
                onClose()
                setTimeout(onDone, 800)
                const r = await window.omnitux.wsl.move(state.source, folder)
                if (r.ok) toast.push('success', tr('Przeniesiono {0}', state.source))
                else toast.push('error', r.error, 12000)
                onDone()
              }}
            >
              {tr('Przenieś')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <p className="text-xs break-all text-muted-foreground">{tr('Teraz: {0}', state.from ?? '—')}</p>
          {folderField}
          {same && <p className="text-xs text-amber-600 dark:text-amber-400">{tr('Dystrybucja już jest w tym folderze.')}</p>}
        </div>
      </Dialog>
    )
  }

  const nameError = !name ? null : !NAME_RE.test(name) ? tr('Tylko litery, cyfry, „.”, „-” i „_”.') : existing.includes(name) ? tr('Taka nazwa już istnieje.') : null
  const ready = name && !nameError && folder && (state.kind === 'clone' || file)

  return (
    <Dialog
      open
      onClose={onClose}
      title={state.kind === 'clone' ? tr('Klonuj {0}', state.source) : tr('Importuj dystrybucję')}
      description={state.kind === 'clone' ? tr('Powstanie niezależna kopia z tymi samymi plikami i kontami.') : tr('Dodaj dystrybucję z pliku .tar (np. z eksportu).')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr('Anuluj')}
          </Button>
          <Button
            disabled={!ready}
            onClick={async () => {
              onClose()
              // Postep widac na stronie jako zadanie z paskiem i Anuluj; tu tylko wynik.
              setTimeout(onDone, 800)
              const r = state.kind === 'clone' ? await window.omnitux.wsl.clone(state.source, name, folder) : await window.omnitux.wsl.importFrom(name, folder, file)
              if (r.ok) toast.push('success', state.kind === 'clone' ? tr('Utworzono {0}', name) : tr('Zaimportowano {0}', name))
              else if (r.error !== tr('Anulowano.')) toast.push('error', r.error ?? tr('Błąd'))
              onDone()
            }}
          >
            {state.kind === 'clone' ? tr('Klonuj') : tr('Importuj')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {state.kind === 'import' && (
          <Field label={tr('Plik archiwum')}>
            <div className="flex gap-2">
              <Input value={file} readOnly placeholder="C:\…\dystrybucja.tar" />
              <Button variant="outline" size="icon" onClick={async () => { const f = await window.omnitux.pickTarFile(); if (f) setFile(f) }}>
                <FolderOpen />
              </Button>
            </div>
          </Field>
        )}
        <Field label={tr('Nazwa nowej dystrybucji')} hint={nameError ?? undefined}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('np. Ubuntu-test')} />
        </Field>
        {folderField}
      </div>
    </Dialog>
  )
}

export function DistrosPage({ onBulk }: { onBulk?(distro: string): void } = {}) {
  const toast = useToast()
  const [distros, setDistros] = useState<WslDistro[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [browsing, setBrowsing] = useState<string | null>(null)
  const [guiFor, setGuiFor] = useState<string | null>(null)
  const [packagesFor, setPackagesFor] = useState<string | null>(null)
  const [pluginFor, setPluginFor] = useState<{ plugin: string; view: string; distro: string } | null>(null)
  const [settingsFor, setSettingsFor] = useState<string | null>(null)
  const [openCards, setOpenCards] = useState<string[]>(loadOpen)
  const { plugins } = usePlugins()
  const names = distros?.map((d) => d.name) ?? []
  // Zadania tej strony, ktore nie naleza do zadnej karty (np. import nowej dystrybucji, aktualizacja WSL).
  const looseTasks = useTaskList((t) => taskPage(t.kind) === 'distros' && (!t.distro || !names.includes(t.distro)))

  const load = useCallback(async () => {
    const res = await window.omnitux.wsl.list()
    if (res.ok) {
      setDistros(res.distros)
      setError(null)
    } else setError(res.error)
  }, [])

  useEffect(() => {
    load()
    // Odswiezamy stan (dziala/zatrzymana) co 5 sekund.
    const t = setInterval(() => !document.hidden && load(), 5000)
    // Po powrocie okna z zasobnika od razu swiezy stan.
    const onVis = () => !document.hidden && load()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [load])

  const toggle = (name: string) =>
    setOpenCards((o) => {
      const next = o.includes(name) ? o.filter((x) => x !== name) : [...o, name]
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next))
      } catch {
        /* bez zapamietywania */
      }
      return next
    })

  const openPlugin = pluginFor && plugins.find((p) => p.manifest.id === pluginFor.plugin)
  const openView = openPlugin?.manifest.views.find((v) => v.id === pluginFor!.view)
  if (pluginFor && openPlugin && openView)
    return (
      <>
        <PluginView
          key={`${pluginFor.plugin}:${pluginFor.view}:${pluginFor.distro}`}
          plugin={openPlugin}
          view={openView}
          distro={pluginFor.distro}
          onBack={() => setPluginFor(null)}
          onSettings={openPlugin.manifest.settings?.length ? () => setSettingsFor(openPlugin.manifest.id) : undefined}
        />
        {settingsFor === openPlugin.manifest.id && <PluginSettingsDialog plugin={openPlugin} onClose={() => setSettingsFor(null)} />}
      </>
    )
  if (packagesFor) return <PackagesView distro={packagesFor} onBack={() => setPackagesFor(null)} />
  if (browsing) return <FileBrowser distro={browsing} onBack={() => setBrowsing(null)} />

  const running = distros?.filter((d) => d.running) ?? []
  const stopped = distros?.filter((d) => !d.running) ?? []
  const total = distros?.reduce((n, d) => n + (d.diskBytes ?? 0), 0) ?? 0
  const card = (d: WslDistro) => (
    <DistroCard
      key={d.name}
      d={d}
      open={openCards.includes(d.name)}
      onToggle={() => toggle(d.name)}
      onChanged={load}
      onFiles={() => setBrowsing(d.name)}
      onGui={() => setGuiFor(d.name)}
      onPackages={() => setPackagesFor(d.name)}
      onDialog={setDialog}
      onPlugin={(p, v) => setPluginFor({ plugin: p, view: v, distro: d.name })}
      onBulk={onBulk ? () => onBulk(d.name) : undefined}
    />
  )

  return (
    <>
      <PageHeader
        title={tr('Dystrybucje WSL')}
        description={distros && distros.length > 0 ? tr('{0} zainstalowane · {1} działa · razem {2}', distros.length, running.length, formatBytes(total)) : tr('Zainstalowane systemy Linux w WSL.')}
        action={
          <div className="flex gap-2">
            <Button variant="ghost" size="icon" title={tr('Odśwież')} onClick={load}>
              <RefreshCw />
            </Button>
            <Button variant="outline" onClick={() => setDialog({ kind: 'import' })}>
              <Import />
              {tr('Importuj')}
            </Button>
          </div>
        }
      />
      {error && <p className="mb-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {looseTasks.map((t) => (
        <TaskBanner key={t.id} task={t} />
      ))}
      {!distros && !error && (
        <Frame>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-4">
              <div className="size-2 rounded-full bg-muted" />
              <div className="h-4 w-40 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </Frame>
      )}
      {distros?.length === 0 && (
        <div className="flex flex-col items-center rounded-2xl border border-dashed py-16 text-center">
          <Power className="mb-3 size-6 text-muted-foreground" />
          <p className="font-medium">{tr('Brak dystrybucji WSL')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{tr('Zainstaluj pierwszą z pliku ISO albo zaimportuj archiwum .tar.')}</p>
        </div>
      )}
      {running.length > 0 && (
        <Section title={tr('Działające')} count={running.length}>
          <Frame>{running.map(card)}</Frame>
        </Section>
      )}
      {stopped.length > 0 && (
        <Section title={tr('Zatrzymane')} count={stopped.length}>
          <Frame>{stopped.map(card)}</Frame>
        </Section>
      )}
      {distros && (
        <Section title={tr('System WSL')}>
          <Frame>
            <Row>
              <div className="min-w-0 flex-1">
                <p className="text-sm">{tr('Wyłącz wszystkie dystrybucje')}</p>
                <p className="text-xs text-muted-foreground">{tr('Zatrzymuje WSL razem z maszyną wirtualną. Zwalnia pamięć.')}</p>
              </div>
              <Button variant="outline" size="sm" disabled={running.length === 0} onClick={() => toast.run(tr('Wyłączanie WSL…'), tr('WSL wyłączony'), () => window.omnitux.wsl.shutdown()).then(load)}>
                <PowerOff />
                {tr('Wyłącz')}
              </Button>
            </Row>
            <Row>
              <div className="min-w-0 flex-1">
                <p className="text-sm">{tr('Aktualizuj WSL')}</p>
                <p className="text-xs text-muted-foreground">{tr('Pobiera najnowszą wersję WSL od Microsoftu.')}</p>
              </div>
              <Button variant="outline" size="sm" disabled={looseTasks.some((t) => t.kind === 'wsl-update' && t.state === 'running')} onClick={() => window.omnitux.gui.updateWsl()}>
                <RefreshCw />
                {tr('Aktualizuj')}
              </Button>
            </Row>
          </Frame>
        </Section>
      )}
      {guiFor && <GuiDialog distro={guiFor} onClose={() => { setGuiFor(null); load() }} />}
      <NewDistroDialog state={dialog} existing={names} onClose={() => setDialog(null)} onDone={load} />
    </>
  )
}
