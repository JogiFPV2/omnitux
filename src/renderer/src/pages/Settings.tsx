import { useEffect, useState } from 'react'
import type { SystemInfo, TraySettings } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { PluginIcon, usePlugins } from '@/lib/plugins'
import { usePluginBar, type BarMode } from '@/lib/pluginbar'
import { cn } from '@/lib/utils'
import { lang, languageSetting, setLanguage, tr } from '@/lib/i18n'
import { LANGUAGES, isLang } from '../../../shared/i18n'
import { FolderOpen, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { UpdateBanner } from '@/components/UpdateBanner'
import { errText, usePrefs } from '@/lib/prefs'
import { useUpdates } from '@/lib/updates'

const MODES: { id: BarMode; label: string }[] = [
  { id: 'dropdown', label: tr('Okno rozwijane') },
  { id: 'navigate', label: tr('Przejście do widoku') },
  { id: 'inline', label: tr('Dane na pasku') }
]

const selectCls = 'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

/** Ustawienia paska pluginow: wlaczenie, miejsce i lista ikon z trybem klikniecia. */
function PluginBarSettings() {
  const { bar, update, setItem } = usePluginBar()
  const { plugins } = usePlugins()
  const views = plugins.filter((p) => p.enabled).flatMap((p) => p.manifest.views.map((v) => ({ p, v, key: `${p.manifest.id}:${v.id}` })))
  return (
    <Card>
      <CardHeader title={tr('Pasek pluginów')} description={tr('Ikony pluginów nad albo pod treścią okna. Dla każdego wybierz, co robi kliknięcie.')} />
      <CardBody className="divide-y">
        <div className="flex items-center justify-between py-2.5 text-sm">
          <span>{tr('Pokaż pasek')}</span>
          <Switch checked={bar.enabled} onChange={(v) => update({ enabled: v })} />
        </div>
        <div className="flex items-center justify-between py-2.5 text-sm">
          <span className={cn(!bar.enabled && 'text-muted-foreground')}>{tr('Miejsce')}</span>
          <div className="flex rounded-md border p-0.5">
            {(['top', 'bottom'] as const).map((pos) => (
              <button
                key={pos}
                disabled={!bar.enabled}
                onClick={() => update({ position: pos })}
                className={cn('rounded px-3 py-1 text-xs disabled:opacity-50', bar.position === pos ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {pos === 'top' ? tr('Góra') : tr('Dół')}
              </button>
            ))}
          </div>
        </div>
        {views.length === 0 ? (
          <p className="py-2.5 text-sm text-muted-foreground">{tr('Brak włączonych pluginów. Włącz je na stronie Pluginy.')}</p>
        ) : (
          views.map(({ p, v, key }) => {
            const item = bar.items.find((i) => i.key === key)
            return (
              <div key={key} className="flex items-center gap-3 py-2 text-sm">
                <PluginIcon name={p.manifest.icon} className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate">{v.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {p.manifest.name}
                    {v.scope === 'distro' && tr(' · z wyborem dystrybucji (dane na pasku: domyślna)')}
                  </p>
                </div>
                <select
                  className={selectCls}
                  disabled={!bar.enabled || !item}
                  value={item?.mode ?? 'dropdown'}
                  onChange={(e) => setItem(key, { key, mode: e.target.value as BarMode })}
                >
                  {MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <Switch checked={!!item} disabled={!bar.enabled} onChange={(on) => setItem(key, on ? { key, mode: v.summary ? 'inline' : 'dropdown' } : null)} />
              </div>
            )
          })
        )}
      </CardBody>
    </Card>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  )
}

/** Zasobnik systemowy: krzyzyk chowa okno, a tryb oszczedny zwalnia schowane okno. */
function TraySettingsRows() {
  const [s, setS] = useState<TraySettings | null>(null)
  useEffect(() => void window.omnitux.tray.get().then(setS), [])
  const update = async (next: Partial<TraySettings>) => setS(await window.omnitux.tray.set(next))
  if (!s) return null
  return (
    <>
      <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <div>
          <p>{tr('Zamykaj do zasobnika')}</p>
          <p className="text-xs text-muted-foreground">{tr('Krzyżyk chowa okno obok zegara. Aplikację kończy „Zakończ” w menu ikony.')}</p>
        </div>
        <Switch checked={s.tray} onChange={(v) => update({ tray: v })} />
      </div>
      <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <div>
          <p className={cn(!s.tray && 'text-muted-foreground')}>{tr('Tryb oszczędny w zasobniku')}</p>
          <p className="text-xs text-muted-foreground">{tr('Schowane okno jest zwalniane, gdy nic nie trwa: mniej pamięci i procesora. Otwiera się wtedy po sekundzie.')}</p>
        </div>
        <Switch checked={s.eco} disabled={!s.tray} onChange={(v) => update({ eco: v })} />
      </div>
    </>
  )
}

/** Domyslny folder, login i haslo dla nowych dystrybucji WSL. */
function InstallDefaults() {
  const toast = useToast()
  const { prefs, update } = usePrefs()
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const savedUser = prefs?.user
  useEffect(() => setUser(savedUser ?? ''), [savedUser])
  if (!prefs) return null
  const save = async (next: Parameters<typeof update>[0], done: string) => {
    try {
      await update(next)
      toast.push('success', done)
      return true
    } catch (e) {
      toast.push('error', errText(e), 9000)
      return false
    }
  }
  const passError = pass && pass2 && pass !== pass2 ? tr('Hasła się różnią.') : pass.includes(':') ? tr('Hasło nie może zawierać dwukropka.') : ''
  const dirty = user !== prefs.user || !!pass
  return (
    <Card>
      <CardHeader title={tr('Nowe dystrybucje WSL')} description={tr('Te wartości wypełniają formularz instalacji w WSL. W formularzu możesz je zmienić.')} />
      <CardBody className="grid gap-4">
        <Field label={tr('Domyślny folder')} hint={tr('Każda dystrybucja dostanie w nim własny podfolder.')}>
          <div className="flex gap-2">
            <Input value={prefs.distroFolder} readOnly placeholder="C:\\WSL" />
            <Button variant="outline" size="icon" title={tr('Wybierz folder')} onClick={async () => { const p = await window.omnitux.pickFolder(); if (p) await save({ distroFolder: p }, tr('Zapisano folder')) }}>
              <FolderOpen />
            </Button>
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={tr('Domyślny login')} hint={tr('Małe litery, cyfry, „-” i „_”.')}>
            <Input value={user} onChange={(e) => setUser(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))} placeholder={tr('np. pawel')} />
          </Field>
          <Field label={tr('Domyślne hasło')} hint={passError || (prefs.hasPassword ? tr('Hasło jest zapisane.') : tr('Hasło nie jest zapisane.'))}>
            <Input type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={prefs.hasPassword ? '••••••••' : ''} />
          </Field>
          <Field label={tr('Powtórz hasło')}>
            <Input type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">{tr('Hasło jest szyfrowane przez Windows i działa tylko na Twoim koncie na tym komputerze.')}</p>
          {prefs.hasPassword && (
            <Button variant="ghost" size="sm" onClick={() => save({ password: null }, tr('Usunięto zapisane hasło'))}>
              {tr('Usuń hasło')}
            </Button>
          )}
          <Button
            size="sm"
            disabled={!dirty || !!passError || pass !== pass2}
            onClick={async () => {
              if (await save({ user, ...(pass ? { password: pass } : {}) }, tr('Zapisano'))) {
                setPass('')
                setPass2('')
              }
            }}
          >
            {tr('Zapisz')}
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

/** Powiadomienia i aktualizacje aplikacji. */
function AppRows() {
  const { prefs, update } = usePrefs()
  const u = useUpdates()
  if (!prefs) return null
  const toggles = [
    { key: 'notify', label: tr('Powiadomienia'), text: tr('Windows powiadomi o końcu dłuższego zadania, gdy okno jest w tle.') },
    { key: 'updateCheck', label: tr('Sprawdzaj aktualizacje przy starcie'), text: tr('Aplikacja pyta GitHub o najnowsze wydanie.') },
    { key: 'updateTest', label: tr('Wersje testowe'), text: tr('Proponuj też wydania testowe, zanim trafią do wszystkich.') }
  ] as const
  return (
    <>
      {toggles.map((t) => (
        <div key={t.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <div>
            <p>{t.label}</p>
            <p className="text-xs text-muted-foreground">{t.text}</p>
          </div>
          <Switch checked={prefs[t.key]} onChange={(v) => void update({ [t.key]: v }).then(() => { if (t.key === 'updateTest') void u.check() })} />
        </div>
      ))}
      <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
        <span className={u.error ? 'text-destructive' : 'text-muted-foreground'}>{u.error || (u.update ? tr('Nowa wersja: {0}', u.update.version) : u.checked ? tr('Masz najnowszą wersję.') : tr('Aktualizacje'))}</span>
        <Button variant="outline" size="sm" disabled={u.checking} onClick={u.check}>
          {u.checking ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
          {tr('Sprawdź teraz')}
        </Button>
      </div>
    </>
  )
}

export function SettingsPage({ system }: { system: SystemInfo | null }) {
  const [logPath, setLogPath] = useState('…')
  const [version, setVersion] = useState('…')
  useEffect(() => {
    void window.omnitux.getLogPath().then(setLogPath)
    void window.omnitux.getVersion().then(setVersion)
  }, [])
  return (
    <>
      <PageHeader title={tr('Ustawienia')} />
      <UpdateBanner />
      <div className="grid gap-4">
        <InstallDefaults />
        <Card>
          <CardHeader title={tr('Ogólne')} />
          <CardBody className="divide-y">
            <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-muted-foreground">{tr('Język interfejsu')}</span>
              <select
                className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                value={languageSetting()}
                onChange={(e) => setLanguage(isLang(e.target.value) ? e.target.value : 'auto')}
              >
                <option value="auto">
                  {tr('Automatycznie (język systemu)')} · {LANGUAGES.find((l) => l.code === lang)?.name}
                </option>
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <TraySettingsRows />
            <AppRows />
            <Row label={tr('Wersja aplikacji')} value={version} />
            <Row label={tr('Plik logu')} value={logPath} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr('System')} />
          <CardBody className="divide-y">
            <Row label="Windows" value={system ? `${system.windowsName} (${system.windowsBuild ?? '—'})` : '…'} />
            <Row label={tr('Administrator')} value={system ? (system.isAdmin ? tr('tak') : tr('nie')) : '…'} />
            <Row label="WSL" value={system ? (system.wsl.version ?? tr('brak')) : '…'} />
          </CardBody>
        </Card>
        <PluginBarSettings />
      </div>
    </>
  )
}
