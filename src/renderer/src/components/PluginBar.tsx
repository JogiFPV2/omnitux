import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { InstalledPlugin, PluginView as View } from '../../../shared/plugins'
import { PluginIcon, usePlugins } from '@/lib/plugins'
import { usePluginBar, type BarItem } from '@/lib/pluginbar'
import { PluginView } from '@/pages/PluginView'
import { cn } from '@/lib/utils'
import type { PageId } from './Sidebar'
import { tr } from '@/lib/i18n'

interface Resolved {
  item: BarItem
  plugin: InstalledPlugin
  view: View
}

/** Domyslna dystrybucja: dla danych na pasku z widokow "distro". */
function useDefaultDistro() {
  const [d, setD] = useState<string | null>(null)
  useEffect(() => {
    window.omnitux.wsl.list().then((r) => r.ok && setD((r.distros.find((x) => x.isDefault) ?? r.distros[0])?.name ?? null))
  }, [])
  return d
}

function InlineData({ r, distro }: { r: Resolved; distro: string | null }) {
  const [text, setText] = useState<string>('…')
  const needsDistro = r.view.scope === 'distro'
  useEffect(() => {
    if (needsDistro && !distro) return
    let alive = true
    const tick = () =>
      window.omnitux.plugins.runSummary(r.plugin.manifest.id, r.view.id, needsDistro ? distro : null).then((res) => alive && setText(res.ok ? res.text || '—' : tr('błąd')))
    tick()
    const t = setInterval(() => !document.hidden && tick(), Math.max(5, r.view.refreshSeconds ?? 10) * 1000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [r.plugin.manifest.id, r.view.id, r.view.refreshSeconds, needsDistro, distro])
  return <span className="max-w-48 truncate text-xs tabular-nums">{text}</span>
}

/** Pasek pluginow: ikony z oknem rozwijanym, przejsciem do widoku albo danymi na pasku. */
export function PluginBar({ onNavigate, onSettings }: { onNavigate(p: PageId): void; onSettings(pluginId: string): void }) {
  const { bar } = usePluginBar()
  const { plugins } = usePlugins()
  const distro = useDefaultDistro()
  const [open, setOpen] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(null)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const items: Resolved[] = bar.items.flatMap((item) => {
    const [pid, vid] = item.key.split(':')
    const plugin = plugins.find((p) => p.manifest.id === pid && p.enabled)
    const view = plugin?.manifest.views.find((v) => v.id === vid)
    return plugin && view ? [{ item, plugin, view }] : []
  })
  if (!bar.enabled || items.length === 0) return null
  const top = bar.position === 'top'
  const current = items.find((r) => r.item.key === open)

  return (
    <div ref={ref} className={cn('relative flex h-9 shrink-0 items-center gap-1 overflow-x-auto px-3', top ? 'border-b' : 'border-t')}>
      {items.map((r) => {
        const click = () => {
          if (r.item.mode === 'dropdown') setOpen((o) => (o === r.item.key ? null : r.item.key))
          else onNavigate(`plugin:${r.plugin.manifest.id}:${r.view.id}`)
        }
        return (
          <button
            key={r.item.key}
            onClick={click}
            title={`${r.view.title} · ${r.plugin.manifest.name}`}
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4',
              open === r.item.key && 'bg-accent text-foreground'
            )}
          >
            <PluginIcon name={r.plugin.manifest.icon} />
            {r.item.mode === 'inline' && <InlineData r={r} distro={distro} />}
          </button>
        )
      })}
      {current && (
        <div
          className={cn(
            'fixed left-1/2 z-40 max-h-[70vh] w-[min(760px,calc(100vw-2rem))] -translate-x-1/2 overflow-y-auto rounded-xl border bg-popover p-5 text-popover-foreground shadow-2xl',
            top ? 'top-[5.25rem]' : 'bottom-12'
          )}
        >
          <button className="absolute top-3 right-3 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" title={tr('Zamknij')} onClick={() => setOpen(null)}>
            <X className="size-4" />
          </button>
          <PluginView
            key={current.item.key}
            plugin={current.plugin}
            view={current.view}
            distro={null}
            onSettings={current.plugin.manifest.settings?.length ? () => onSettings(current.plugin.manifest.id) : undefined}
          />
        </div>
      )}
    </div>
  )
}
