import { useEffect, useMemo, useState } from 'react'
import { usePageShown } from '@/lib/page'
import { CircleAlert, CircleCheck, Circle, HardDrive, LoaderCircle, Lock, Play, RefreshCw, ShieldAlert, Usb, X } from 'lucide-react'
import type { IsoFile, IsoInfo, PhysicalDisk, StepState, SystemInfo } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { FormSection, Frame, ProgressFooter, Section, TaskBanner } from '@/components/layout'
import { useTask, useTaskList } from '@/lib/tasks'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { cn, formatBytes } from '@/lib/utils'
import { IsoPicker, useIsoJob } from './Wsl'
import { LogView } from './Packages'
import { familyLabel } from '@/lib/family'
import { useToast } from '@/components/ui/toast'
import { tr } from '@/lib/i18n'

function isLocked(d: PhysicalDisk) {
  // Dysk z Windowsem (systemowy lub rozruchowy) nigdy nie moze byc celem instalacji.
  return d.isSystem || d.isBoot
}

function DiskRow({ disk, selected, onSelect }: { disk: PhysicalDisk; selected: boolean; onSelect(): void }) {
  const locked = isLocked(disk)
  const removable = disk.busType === 'USB'
  return (
    <button
      disabled={locked}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-3 px-4 py-3 text-left transition-colors',
        locked ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent/40',
        selected && 'bg-primary/[0.07] shadow-[inset_3px_0_0_var(--primary)]'
      )}
    >
      <div className="flex size-9 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-4">{removable ? <Usb /> : <HardDrive />}</div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">
          {tr('Dysk')}{' '}{disk.number} · {disk.name}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatBytes(disk.sizeBytes)} · {disk.busType || '—'} · {disk.partitionStyle === 'RAW' ? 'niezainicjowany' : disk.partitionStyle}
        </p>
      </div>
      {locked ? (
        <Badge>
          <Lock />
          Windows
        </Badge>
      ) : selected ? (
        <Badge tone="primary">{tr('Wybrany')}</Badge>
      ) : null}
    </button>
  )
}

function LayoutPreview({ disk }: { disk: PhysicalDisk | null }) {
  const total = disk?.sizeBytes ?? 0
  const efi = 512 * 1024 ** 2
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs text-muted-foreground">{tr('Proponowany układ. Cały wybrany dysk zostanie wyczyszczony.')}</p>
      <div>
        <div className="flex h-10 overflow-hidden rounded-lg border text-[11px] font-medium">
          <div className="flex w-[14%] items-center justify-center bg-chart-2/25">EFI</div>
          <div className="flex flex-1 items-center justify-center bg-primary/15">/ (ext4)</div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
          <span>{tr('EFI · FAT32 ·')}{' '}{formatBytes(efi)}</span>
          <span>{tr('System · ext4 ·')}{' '}{total ? formatBytes(Math.max(0, total - efi)) : tr('reszta dysku')}</span>
        </div>
      </div>
    </div>
  )
}

const STEPS = [tr('Odczyt ISO i sprawdzenie komputera'), tr('Przygotowanie dysku (EFI + ext4)'), tr('Kopiowanie systemu z ISO'), tr('Wpis w menu startowym')]
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/
const LOCALE_RE = /^[a-z]{2,3}_[A-Z]{2}\.UTF-8$/
const TZ_RE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/
const KM_RE = /^[a-z]{2,8}(?:-[a-z0-9]+)?$/

/** Domyslny jezyk, strefa i klawiatura z ustawien Windows. */
function systemDefaults() {
  const lang = (navigator.language || 'en-US').replace('-', '_')
  const [l, c] = lang.split('_')
  const locale = c ? `${l.toLowerCase()}_${c.toUpperCase()}.UTF-8` : l.toLowerCase() === 'en' ? 'en_US.UTF-8' : `${l.toLowerCase()}_${l.toUpperCase()}.UTF-8`
  const km = { en: 'us', uk: 'ua', ja: 'jp', zh: 'cn', pt: c === 'BR' ? 'br' : 'pt' }[l.toLowerCase()] ?? l.toLowerCase()
  let tz = 'UTC'
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    /* zostaje UTC */
  }
  return { locale, tz, km }
}

function StepIcon({ state }: { state?: StepState }) {
  if (state === 'running') return <LoaderCircle className="size-4 animate-spin text-primary" />
  if (state === 'ok') return <CircleCheck className="size-4 text-emerald-500" />
  if (state === 'error') return <CircleAlert className="size-4 text-destructive" />
  if (state === 'skipped') return <X className="size-4 text-muted-foreground" />
  return <Circle className="size-4 text-muted-foreground/50" />
}

const gb = (kb: number) => (kb / 1048576).toFixed(1).replace('.', ',') + ' GB'

export function DiskPage({ system }: { system: SystemInfo | null }) {
  const toast = useToast()
  const defaults = useMemo(systemDefaults, [])
  const [iso, setIso] = useState<IsoFile | null>(null)
  const [info, setInfo] = useState<IsoInfo | null>(null)
  const [disks, setDisks] = useState<PhysicalDisk[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [user, setUser] = useState('')
  const [host, setHost] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [locale, setLocale] = useState(defaults.locale)
  const [tz, setTz] = useState(defaults.tz)
  const [km, setKm] = useState(defaults.km)
  const [confirm, setConfirm] = useState('')
  const detect = useIsoJob()
  const inst = useIsoJob()

  const load = async () => {
    setDisks(null)
    setError(null)
    const res = await window.omnitux.listDisks()
    if (res.ok) setDisks(res.disks)
    else setError(res.error)
  }
  useEffect(() => void load(), [])
  // Dyski mogly zostac podlaczone albo zmienione w Partycjach: odswiezamy, gdy nic nie trwa.
  usePageShown('disk', () => !inst.running && inst.result === null && load())

  const pick = (f: IsoFile) => {
    setIso(f)
    setInfo(null)
    detect.start(() => window.omnitux.iso.detect(f.path))
  }
  useEffect(() => {
    const r = detect.result
    if (r?.ok && r.info) {
      setInfo(r.info)
      setHost((h) => h || (r.info!.id || 'linux').replace(/[^A-Za-z0-9-]/g, '').slice(0, 30) || 'linux')
    }
  }, [detect.result])

  const disk = disks?.find((d) => d.number === selected) ?? null
  const supported = info && (info.family === 'debian' || info.family === 'arch')
  const problems = useMemo(() => {
    const p: string[] = []
    if (!info) p.push(tr('Wybierz ISO i poczekaj na odczyt.'))
    else if (!supported) p.push(tr('Na dysk instaluję na razie systemy z rodzin Debian/Ubuntu i Arch.'))
    if (selected === null) p.push(tr('Wybierz dysk docelowy.'))
    if (!USER_RE.test(user) || user === 'root') p.push(tr('Podaj nazwę użytkownika.'))
    if (!HOST_RE.test(host)) p.push(tr('Podaj nazwę komputera.'))
    if (!pass) p.push(tr('Podaj hasło.'))
    else if (pass !== pass2) p.push(tr('Hasła się różnią.'))
    else if (pass.includes(':')) p.push(tr('Hasło nie może zawierać dwukropka.'))
    if (!LOCALE_RE.test(locale)) p.push(tr('Język w formacie np. pl_PL.UTF-8.'))
    if (!TZ_RE.test(tz)) p.push(tr('Strefa czasowa w formacie np. Europe/Warsaw.'))
    if (!KM_RE.test(km)) p.push(tr('Układ klawiatury, np. pl.'))
    if (selected !== null && confirm !== String(selected)) p.push(tr('Wpisz numer dysku, żeby potwierdzić.'))
    return p
  }, [info, supported, selected, user, host, pass, pass2, locale, tz, km, confirm])

  const install = () =>
    inst.start(() => window.omnitux.disk.install({ iso: iso!.path, disk: selected!, confirm, user, password: pass, hostname: host, locale, timezone: tz, keymap: km }))

  useEffect(() => {
    if (inst.result?.ok) toast.push('success', tr('Zainstalowano {0} na dysku {1}', info?.name ?? 'Linux', selected ?? ''))
    if (inst.result) load()
  }, [inst.result]) // eslint-disable-line react-hooks/exhaustive-deps

  // Po udanej instalacji: komunikat o restarcie zostaje, a ten przycisk czysci formularz na kolejna.
  const newInstall = () => {
    setIso(null)
    setInfo(null)
    setSelected(null)
    setConfirm('')
    setUser('')
    setHost('')
    setPass('')
    setPass2('')
    setShowLog(false)
    detect.reset()
    inst.reset()
  }

  const busy = detect.running || inst.running
  const started = inst.running || inst.result !== null
  const task = useTask(inst.lastId)
  const other = useTaskList((t) => t.kind === 'disk-install' && t.id !== inst.lastId)
  const [showLog, setShowLog] = useState(false)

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
      <Badge tone={supported ? 'primary' : 'warning'}>{info.family === 'other' ? tr('inna rodzina') : tr('rodzina {0}', familyLabel(info.family))}</Badge>
      <span>{tr('ok.')}{' '}{gb(info.sizeKb)}{' '}{tr('po rozpakowaniu')}</span>
      {!supported && <span className="text-amber-700 dark:text-amber-300">{tr('Ten system zainstalujesz na razie tylko w WSL.')}</span>}
    </div>
  ) : undefined

  return (
    <>
      <PageHeader title={tr('Instalacja na dysk')} description={tr('Pełna instalacja Linuxa na osobnym dysku fizycznym.')} />
      {system && !system.wsl.supportsMount && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          {tr('Instalacja na dysk wymaga WSL ze Sklepu Microsoft (funkcja „wsl --mount”). Uruchom „wsl --update”.')}
        </div>
      )}
      {other.map((t) => (
        <TaskBanner key={t.id} task={t} />
      ))}
      <div className="border-t">
        <FormSection n={1} done={!!supported} title={tr('Obraz ISO')} description={tr('Plik ISO z wersją live dystrybucji Linuxa.')}>
          <IsoPicker iso={iso} disabled={busy || started} onPick={(f) => !busy && !started && pick(f)} status={status} />
        </FormSection>
        <FormSection n={2} done={selected !== null} title={tr('Dysk docelowy')} description={tr('Dysk z Windowsem jest zablokowany.')}>
          <div className="mb-2 flex justify-end">
            <Button variant="ghost" size="sm" onClick={load} disabled={started}>
              <RefreshCw />
              {tr('Odśwież')}
            </Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Frame>
            {!disks && !error && [0, 1].map((i) => <div key={i} className="m-3 h-10 animate-pulse rounded-lg bg-muted" />)}
            {disks?.map((d) => <DiskRow key={d.number} disk={d} selected={selected === d.number} onSelect={() => !started && (setSelected(d.number), setConfirm(''))} />)}
          </Frame>
          {disks && disks.every(isLocked) && <p className="mt-2 text-sm text-muted-foreground">{tr('Nie znaleziono innego dysku niż systemowy. Podłącz osobny dysk lub pendrive.')}</p>}
          <LayoutPreview disk={disk} />
        </FormSection>
        <FormSection n={3} done={USER_RE.test(user) && HOST_RE.test(host) && !!pass && pass === pass2} title={tr('Konto i ustawienia systemu')} description={tr('Hasło jest potrzebne do logowania i sudo. Aplikacja go nie zapisuje.')} last={!disk || started}>
          <div className="grid gap-4">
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
            <div className="grid gap-4 border-t pt-4 sm:grid-cols-3">
              <Field label={tr('Język')}>
                <Input value={locale} disabled={started} onChange={(e) => setLocale(e.target.value.trim())} />
              </Field>
              <Field label={tr('Strefa czasowa')}>
                <Input value={tz} disabled={started} onChange={(e) => setTz(e.target.value.trim())} />
              </Field>
              <Field label={tr('Układ klawiatury')}>
                <Input value={km} disabled={started} onChange={(e) => setKm(e.target.value.trim().toLowerCase())} />
              </Field>
            </div>
          </div>
        </FormSection>
        {disk && !started && (
          <div className="my-2 rounded-2xl border border-destructive/40 bg-destructive/[0.05] p-5">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold">{tr('Potwierdź wyczyszczenie dysku {0}', disk.number)}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{tr('Wszystko na dysku „{0}” ({1}) zostanie usunięte. Windows i jego dysk zostają nietknięte, a Windows zostaje domyślnym systemem przy starcie.', disk.name, formatBytes(disk.sizeBytes))}</p>
                <div className="mt-3">
                  <Field label={tr('Wpisz numer dysku ({0})', disk.number)}>
                    <Input value={confirm} onChange={(e) => setConfirm(e.target.value.trim())} inputMode="numeric" className="max-w-40" />
                  </Field>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {started && (
        <Section
          className="mt-6"
          title={tr('Instalacja')}
          action={
            <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowLog((v) => !v)}>
              {showLog ? tr('Ukryj dziennik') : tr('Pokaż dziennik')}
            </button>
          }
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((label, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <StepIcon state={inst.steps[i]} />
                <span className={cn(!inst.steps[i] && 'text-muted-foreground')}>{label}</span>
              </div>
            ))}
          </div>
          {inst.running && <p className="mt-3 text-xs text-muted-foreground">{tr('Nie zamykaj aplikacji i nie odłączaj dysku do końca instalacji.')}</p>}
          {inst.result && !inst.result.ok && <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm whitespace-pre-wrap text-destructive">{inst.result.error}</div>}
          {inst.result?.ok && (
            <div className="mt-4 rounded-2xl border border-primary/25 bg-primary/[0.06] p-3 text-sm">
              {tr('Gotowe. Uruchom komputer ponownie i wybierz „{0}” w menu startowym (zwykle klawisz F12, F11, F8 albo Esc przy starcie). Bez wyboru uruchomi się Windows.', info?.name ?? 'Linux')}
            </div>
          )}
          {(showLog || (inst.result && !inst.result.ok)) && (
            <div className="mt-4">
              <LogView text={inst.output} running={inst.running} />
            </div>
          )}
        </Section>
      )}

      {inst.running && task ? (
        <ProgressFooter task={task} />
      ) : (
        <div className="sticky bottom-0 z-10 -mx-8 mt-6 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-8 py-3 backdrop-blur">
          {!started && problems.length > 0 && <span className="mr-auto text-xs text-muted-foreground">{problems[0]}</span>}
          {inst.result?.ok ? (
            <Button variant="outline" onClick={newInstall}>
              {tr('Nowa instalacja')}
            </Button>
          ) : inst.result && !inst.result.ok ? (
            <Button variant="outline" onClick={() => inst.reset()}>
              {tr('Popraw i spróbuj ponownie')}
            </Button>
          ) : (
            !inst.result && (
              <Button variant="destructive" disabled={busy || problems.length > 0 || other.some((t) => t.state === 'running') || (system !== null && !system.wsl.supportsMount)} onClick={install}>
                {inst.running ? <LoaderCircle className="animate-spin" /> : <Play />}
                {inst.running ? tr('Instaluję…') : tr('Wyczyść dysk i zainstaluj')}
              </Button>
            )
          )}
        </div>
      )}
    </>
  )
}
