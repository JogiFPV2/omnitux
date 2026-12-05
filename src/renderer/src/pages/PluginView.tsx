import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Ellipsis, LoaderCircle, RefreshCw, Settings2 } from 'lucide-react'
import type { InstalledPlugin, PluginAction, PluginView as View } from '../../../shared/plugins'
import type { WslDistro } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Menu } from '@/components/ui/menu'
import { useToast } from '@/components/ui/toast'
import { PluginIcon } from '@/lib/plugins'
import { cn } from '@/lib/utils'
import { LogView, useJob } from './Packages'
import { JobBanner } from '@/components/layout'
import { tr } from '@/lib/i18n'

type Row = Record<string, unknown>
type Pending = { action: PluginAction; row: Row | null; input: string } | null

/** Wstawia wartosci wiersza w tekst, np. "Usunac {name}?" */
function fill(text: string, row: Row | null) {
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, k: string) => String(row?.[k] ?? ''))
}

// Wybor dystrybucji jest potrzebny, gdy lista albo akcje u gory dzialaja w WSL.
// Akcje wiersza w widoku globalnym uzywaja kolumny "distro" z wiersza, jesli jest.
function badgeTone(t: string) {
  if (/^(running|up|active|ok|tak|on|enabled|healthy|działa|połączony|zainstalowany|włączone)/i.test(t)) return 'success' as const
  if (/^(błąd|error|failed|fail)/i.test(t)) return 'danger' as const
  if (/^(uwaga|warning|konflikt|restarting)/i.test(t)) return 'warning' as const
  return 'neutral' as const
}

const usesWsl = (v: View) => [v.list, ...(v.actions ?? [])].some((s) => s && s.runtime !== 'powershell')

/** Widok pluginu: lista z wierszami, akcje u gory i przy wierszach, dziennik wykonania. */
export function PluginView({ plugin, view, distro: fixedDistro, onBack, onSettings }: { plugin: InstalledPlugin; view: View; distro: string | null; onBack?(): void; onSettings?(): void }) {
  const toast = useToast()
  const api = window.omnitux.plugins
  const needsDistro = !fixedDistro && (!!view.distroPicker || view.scope === 'distro' || usesWsl(view))
  const [distros, setDistros] = useState<WslDistro[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  const distro = fixedDistro ?? picked
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState<Pending>(null)
  const [showLog, setShowLog] = useState(false)

  const load = useCallback(async () => {
    if (!view.list) return
    if (needsDistro && !distro) return
    setLoading(true)
    const res = await api.runList(plugin.manifest.id, view.id, distro)
    setLoading(false)
    if (res.ok) {
      setRows(res.rows)
      setError(null)
    } else setError(res.error)
  }, [api, plugin.manifest.id, view.id, view.list, distro, needsDistro])

  const job = useJob((ok) => {
    toast.push(ok ? 'success' : 'error', ok ? tr('Gotowe') : tr('Akcja nie powiodła się, zobacz dziennik'))
    load()
  })

  useEffect(() => {
    if (!needsDistro) return
    window.omnitux.wsl.list().then((r) => {
      if (!r.ok) return
      setDistros(r.distros)
      setPicked((p) => p ?? (r.distros.find((d) => d.isDefault) ?? r.distros[0])?.name ?? null)
    })
  }, [needsDistro])

  useEffect(() => {
    setRows(null)
    load()
  }, [load])

  useEffect(() => {
    if (!view.refreshSeconds) return
    const t = setInterval(() => !document.hidden && !job.running && load(), Math.max(2, view.refreshSeconds) * 1000)
    return () => clearInterval(t)
  }, [view.refreshSeconds, load, job.running])

  const run = async (action: PluginAction, row: Row | null, input: string | null) => {
    setPending(null)
    const target = !fixedDistro && row && typeof row.distro === 'string' && row.distro ? row.distro : distro
    if (action.terminal) {
      await api.runAction(plugin.manifest.id, view.id, action.id, target, row, input)
      toast.push('success', tr('Otwarto okno: {0}', action.label))
      return
    }
    setShowLog(true)
    await job.start(() => api.runAction(plugin.manifest.id, view.id, action.id, target, row, input))
  }

  const trigger = (action: PluginAction, row: Row | null) => {
    if (action.input || action.confirm) setPending({ action, row, input: action.input?.default ?? '' })
    else run(action, row, null)
  }

  const columns = view.list?.columns ?? []
  const rowActions = view.rowActions ?? []
  const busy = job.running

  const subtitle = useMemo(() => [plugin.manifest.name, fixedDistro].filter(Boolean).join(' · '), [plugin.manifest.name, fixedDistro])

  return (
    <div>
      {onBack && (
        <button onClick={onBack} className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          {tr('Wróć')}
        </button>
      )}
      <PageHeader
        title={view.title}
        description={view.description ?? subtitle}
        action={
          <div className="flex items-center gap-1.5">
            {onSettings && (
              <Button variant="ghost" size="icon" className="size-8" title={tr('Ustawienia pluginu')} onClick={onSettings}>
                <Settings2 />
              </Button>
            )}
            {view.list && (
              <Button variant="ghost" size="icon" className="size-8" title={tr('Odśwież')} onClick={load} disabled={loading}>
                <RefreshCw className={cn(loading && 'animate-spin')} />
              </Button>
            )}
          </div>
        }
      />

      {needsDistro && (
        <div className="mb-4 flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{tr('Dystrybucja:')}</span>
          <select
            value={picked ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {distros.length === 0 && <option value="">{tr('brak dystrybucji')}</option>}
            {distros.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {(view.actions?.length ?? 0) > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {view.actions!.map((a) => (
            <Button key={a.id} variant="outline" size="sm" className={cn(a.danger && 'text-destructive hover:text-destructive')} disabled={busy || (needsDistro && !distro)} onClick={() => trigger(a, null)}>
              <PluginIcon name={a.icon ?? 'play'} />
              {a.label}
            </Button>
          ))}
        </div>
      )}

      {view.list && (
        <div className="rounded-xl border bg-card">
          {error ? (
            <p className="p-5 font-mono text-xs whitespace-pre-wrap text-destructive">{error}</p>
          ) : rows === null ? (
            <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {tr('Wczytywanie…')}
            </div>
          ) : rows.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">{view.list.empty ?? tr('Brak pozycji.')}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  {columns.map((c) => (
                    <th key={c.key} className="px-4 py-2.5 font-medium">
                      {c.label}
                    </th>
                  ))}
                  {rowActions.length > 0 && <th className="w-px" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b last:border-0 hover:bg-accent/40">
                    {columns.map((c) => {
                      const v = r[c.key]
                      const text = v === null || v === undefined ? '' : String(v)
                      return (
                        <td key={c.key} className={cn('max-w-72 truncate px-4 py-2', c.style === 'mono' && 'font-mono text-xs')} title={text}>
                          {c.style === 'badge' ? text && <Badge tone={badgeTone(text)}>{text}</Badge> : text}
                        </td>
                      )
                    })}
                    {rowActions.length > 0 && (
                      <td className="px-2 py-1 text-right whitespace-nowrap">
                        {rowActions.length <= 2 ? (
                          rowActions.map((a) => (
                            <Button key={a.id} variant="ghost" size="icon" className={cn('size-8', a.danger && 'text-destructive')} title={a.label} disabled={busy} onClick={() => trigger(a, r)}>
                              <PluginIcon name={a.icon ?? 'play'} />
                            </Button>
                          ))
                        ) : (
                          <div className="inline-block">
                            <Menu
                              trigger={(toggle) => (
                                <Button variant="ghost" size="icon" className="size-8" title={tr('Akcje')} disabled={busy} onClick={toggle}>
                                  <Ellipsis />
                                </Button>
                              )}
                              items={rowActions.map((a, k) => ({
                                label: a.label,
                                icon: <PluginIcon name={a.icon ?? 'play'} />,
                                danger: a.danger,
                                separatorBefore: a.danger && k > 0 && !rowActions[k - 1].danger,
                                onClick: () => trigger(a, r)
                              }))}
                            />
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {showLog && (
        <div className="mt-4">
          <JobBanner id={job.id} className="mb-3" />
          <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
            {tr('Dziennik')}
            <div className="flex-1" />
            {!busy && (
              <button className="hover:text-foreground" onClick={() => setShowLog(false)}>
                {tr('Ukryj')}
              </button>
            )}
          </div>
          <LogView text={job.output} running={busy} />
        </div>
      )}

      {pending && (
        <Dialog
          open
          onClose={() => setPending(null)}
          title={pending.action.label}
          description={pending.action.confirm ? fill(pending.action.confirm, pending.row) : undefined}
          footer={
            <>
              <Button variant="outline" onClick={() => setPending(null)}>
                {tr('Anuluj')}
              </Button>
              <Button
                variant={pending.action.danger ? 'destructive' : 'default'}
                disabled={!!pending.action.input && !pending.input.trim()}
                onClick={() => run(pending.action, pending.row, pending.action.input ? pending.input : null)}
              >
                {pending.action.danger ? tr('Tak, wykonaj') : tr('Uruchom')}
              </Button>
            </>
          }
        >
          {pending.action.input && (
            <Field label={pending.action.input.label}>
              <Input
                autoFocus
                value={pending.input}
                placeholder={pending.action.input.placeholder}
                onChange={(e) => setPending({ ...pending, input: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && pending.input.trim() && run(pending.action, pending.row, pending.input)}
              />
            </Field>
          )}
        </Dialog>
      )}
    </div>
  )
}
