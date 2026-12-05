import { useEffect, useState } from 'react'
import { Download, Ellipsis, FileArchive, RotateCcw, Settings2, ShieldAlert, Trash2 } from 'lucide-react'
import type { InstalledPlugin, PluginManifest, PluginPermission, SettingValues } from '../../../shared/plugins'
import { PageHeader } from '@/components/PageHeader'
import { Section } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input, Textarea } from '@/components/ui/input'
import { Menu } from '@/components/ui/menu'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { PluginIcon, usePlugins } from '@/lib/plugins'
import { tr } from '@/lib/i18n'

const PERMISSION_LABEL: Record<PluginPermission, string> = {
  wsl: tr('komendy w WSL'),
  'wsl-root': tr('komendy jako root w WSL'),
  windows: tr('komendy PowerShell w Windows'),
  network: tr('dostęp do sieci')
}

function Permissions({ list }: { list: PluginPermission[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {list.map((p) => (
        <Badge key={p} tone={p === 'wsl-root' || p === 'windows' ? 'warning' : 'neutral'}>
          {PERMISSION_LABEL[p]}
        </Badge>
      ))}
    </div>
  )
}

// ---------- Ustawienia pluginu ----------

export function PluginSettingsDialog({ plugin, onClose }: { plugin: InstalledPlugin; onClose(): void }) {
  const toast = useToast()
  const { reload } = usePlugins()
  const [values, setValues] = useState<SettingValues>(plugin.values)
  const settings = plugin.manifest.settings ?? []
  const set = (k: string, v: string | number | boolean) => setValues((s) => ({ ...s, [k]: v }))
  const defaults = Object.fromEntries(settings.map((s) => [s.key, s.default ?? (s.type === 'boolean' ? false : s.type === 'number' ? 0 : '')]))

  return (
    <Dialog
      open
      onClose={onClose}
      title={tr('Ustawienia: {0}', plugin.manifest.name)}
      description={tr('Zmiany działają od następnego uruchomienia akcji.')}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => setValues(defaults)} title={tr('Wstawia wartości domyślne pluginu')}>
            <RotateCcw />
            {tr('Przywróć domyślne')}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {tr('Anuluj')}
          </Button>
          <Button
            onClick={async () => {
              await window.omnitux.plugins.saveSettings(plugin.manifest.id, values)
              await reload()
              toast.push('success', tr('Zapisano ustawienia'))
              onClose()
            }}
          >
            {tr('Zapisz')}
          </Button>
        </>
      }
    >
      <div className="-mx-1 flex max-h-[55vh] flex-col gap-4 overflow-y-auto px-1 pb-1">
        {settings.length === 0 && <p className="text-sm text-muted-foreground">{tr('Ten plugin nie ma ustawień.')}</p>}
        {settings.map((s) => {
          const v = values[s.key] ?? defaults[s.key]
          if (s.type === 'boolean')
            return (
              <label key={s.key} className="flex items-start gap-3">
                <div className="flex-1">
                  <p className="text-sm font-medium">{s.label}</p>
                  {s.hint && <p className="text-xs text-muted-foreground">{s.hint}</p>}
                </div>
                <Switch checked={!!v} onChange={(x) => set(s.key, x)} />
              </label>
            )
          return (
            <Field key={s.key} label={s.label} hint={s.hint}>
              {s.type === 'select' ? (
                <select value={String(v)} onChange={(e) => set(s.key, e.target.value)} className="h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  {(s.options ?? []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : s.type === 'textarea' ? (
                <Textarea rows={4} value={String(v)} onChange={(e) => set(s.key, e.target.value)} className="font-mono text-xs" />
              ) : (
                <Input
                  type={s.type === 'password' ? 'password' : s.type === 'number' ? 'number' : 'text'}
                  value={String(v)}
                  onChange={(e) => set(s.key, s.type === 'number' ? Number(e.target.value) : e.target.value)}
                />
              )}
            </Field>
          )
        })}
      </div>
    </Dialog>
  )
}

// ---------- Import .zip ----------

function ImportDialog({ data, onClose }: { data: { token: string; manifest: PluginManifest; files: string[]; replaces: boolean }; onClose(): void }) {
  const toast = useToast()
  const { reload } = usePlugins()
  const m = data.manifest
  const risky = m.permissions.includes('wsl-root') || m.permissions.includes('windows')
  return (
    <Dialog
      open
      onClose={onClose}
      title={tr('Zainstalować „{0}”?', m.name)}
      description={`${m.version}${m.author ? ` · ${m.author}` : ''} · ${tr('Pliki: {0}', data.files.length)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {tr('Anuluj')}
          </Button>
          <Button
            onClick={async () => {
              const res = await toast.run(tr('Instalowanie pluginu…'), tr('Zainstalowano {0}', m.name), () => window.omnitux.plugins.install(data.token))
              if (res.ok) {
                await reload()
                onClose()
              }
            }}
          >
            {tr('Zainstaluj')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">{m.description}</p>
        <div>
          <p className="mb-1.5 text-xs font-medium">{tr('Plugin będzie mógł uruchamiać:')}</p>
          <Permissions list={m.permissions} />
        </div>
        {risky && (
          <p className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
            <ShieldAlert className="size-4 shrink-0" />
            {tr('Instaluj tylko pluginy z zaufanego źródła. Ten plugin ma szerokie uprawnienia.')}
          </p>
        )}
        {data.replaces && <p className="text-xs text-muted-foreground">{tr('Plugin o tym id już jest. Instalacja go zastąpi, ustawienia zostaną.')}</p>}
      </div>
    </Dialog>
  )
}

// ---------- Strona ----------

function PluginCard({ p, onOpenView, onSettings }: { p: InstalledPlugin; onOpenView(viewId: string): void; onSettings(): void }) {
  const toast = useToast()
  const { reload } = usePlugins()
  const m = p.manifest
  const global = m.views.filter((v) => v.scope === 'global')
  const distroViews = m.views.filter((v) => v.scope === 'distro')
  return (
    <div className="flex min-w-0 gap-4 rounded-xl border bg-card p-4">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <PluginIcon name={m.icon} className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{m.name}</p>
          <span className="text-xs text-muted-foreground">{m.version}</span>
          <Badge tone={p.source === 'builtin' ? 'primary' : 'neutral'}>{p.source === 'builtin' ? tr('wbudowany') : tr('z pliku .zip')}</Badge>
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">{m.description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Permissions list={m.permissions} />
          {distroViews.length > 0 && <span className="text-[11px] text-muted-foreground">{tr('· przy dystrybucji:')}{' '}{distroViews.map((v) => v.title).join(', ')}</span>}
        </div>
        {p.enabled && global.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {global.map((v) => (
              <Button key={v.id} variant="outline" size="sm" onClick={() => onOpenView(v.id)}>
                <PluginIcon name={m.icon} />
                {v.title}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="flex items-start gap-1">
        <Button variant="ghost" size="icon" className="size-8" title={tr('Ustawienia')} onClick={onSettings} disabled={!m.settings?.length}>
          <Settings2 />
        </Button>
        <Menu
          trigger={(toggle) => (
            <Button variant="ghost" size="icon" className="size-8" title={tr('Więcej')} onClick={toggle}>
              <Ellipsis />
            </Button>
          )}
          items={[
            {
              label: tr('Przywróć domyślny config'),
              icon: <RotateCcw />,
              disabled: !m.settings?.length,
              onClick: async () => {
                await window.omnitux.plugins.resetSettings(m.id)
                await reload()
                toast.push('success', tr('Przywrócono ustawienia domyślne'))
              }
            },
            { label: tr('Eksportuj do .zip…'), icon: <Download />, onClick: () => window.omnitux.plugins.exportZip(m.id).then((ok) => ok && toast.push('success', tr('Zapisano plik .zip'))) },
            {
              label: tr('Odinstaluj'),
              icon: <Trash2 />,
              danger: true,
              separatorBefore: true,
              disabled: p.source === 'builtin',
              onClick: async () => {
                const res = await toast.run(tr('Odinstalowywanie…'), tr('Odinstalowano {0}', m.name), () => window.omnitux.plugins.uninstall(m.id))
                if (res.ok) await reload()
              }
            }
          ]}
        />
        <div className="pt-1.5 pl-1">
          <Switch
            checked={p.enabled}
            onChange={async (v) => {
              await window.omnitux.plugins.setEnabled(m.id, v)
              await reload()
            }}
          />
        </div>
      </div>
    </div>
  )
}

export function PluginsPage({ onOpenView }: { onOpenView(pluginId: string, viewId: string): void }) {
  const toast = useToast()
  const { plugins, reload } = usePlugins()
  const [settingsFor, setSettingsFor] = useState<InstalledPlugin | null>(null)
  const [importing, setImporting] = useState<{ token: string; manifest: PluginManifest; files: string[]; replaces: boolean } | null>(null)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    reload()
  }, [reload])

  const shown = plugins.filter((p) => !filter || `${p.manifest.name} ${p.manifest.description}`.toLowerCase().includes(filter.toLowerCase()))
  const enabledCount = plugins.filter((p) => p.enabled).length

  return (
    <div>
      <PageHeader
        title={tr('Pluginy')}
        description={tr('Rozszerzenia dla WSL. Włączone: {0} z {1}.', enabledCount, plugins.length)}
        action={
          <Button
            onClick={async () => {
              const file = await window.omnitux.plugins.pickZip()
              if (!file) return
              const res = await window.omnitux.plugins.inspectZip(file)
              if (!res.ok) return toast.push('error', res.error, 9000)
              setImporting({ ...res, replaces: plugins.some((p) => p.manifest.id === res.manifest.id) })
            }}
          >
            <FileArchive />
            {tr('Importuj .zip')}
          </Button>
        }
      />
      <Input placeholder={tr('Szukaj pluginu…')} value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-4" />
      {([true, false] as const).map((on) => {
        const list = shown.filter((p) => p.enabled === on)
        if (!list.length) return null
        return (
          <Section key={String(on)} title={on ? tr('Włączone') : tr('Wyłączone')} count={list.length}>
            <div className="flex flex-col gap-2.5">
              {list.map((p) => (
                <PluginCard key={p.manifest.id} p={p} onOpenView={(v) => onOpenView(p.manifest.id, v)} onSettings={() => setSettingsFor(p)} />
              ))}
            </div>
          </Section>
        )
      })}
      {plugins.length === 0 && <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{tr('Brak pluginów. Zaimportuj plik .zip.')}</p>}
      {settingsFor && <PluginSettingsDialog plugin={settingsFor} onClose={() => setSettingsFor(null)} />}
      {importing && <ImportDialog data={importing} onClose={() => setImporting(null)} />}
    </div>
  )
}
