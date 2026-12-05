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
      <div className="grid gap-4">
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
