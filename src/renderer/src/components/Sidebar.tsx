import { LoaderCircle, Boxes, Cable, PackagePlus, CloudDownload, HardDrive, House, Layers, Palette, Puzzle, Settings, SquareTerminal } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Logo } from './Logo'
import { enabledViews, PluginIcon, usePlugins } from '@/lib/plugins'
import { tr } from '@/lib/i18n'
import { taskPage, useTasks } from '@/lib/tasks'

export type PageId = 'home' | 'wsl' | 'download' | 'disk' | 'partitions' | 'distros' | 'bulk' | 'plugins' | 'cli' | 'themes' | 'settings' | `plugin:${string}:${string}`

const MAIN: { id: PageId; label: string; icon: React.ReactNode; soon?: boolean }[] = [
  { id: 'home', label: tr('Start'), icon: <House /> },
  { id: 'download', label: tr('Pobierz dystrybucję'), icon: <CloudDownload /> },
  { id: 'wsl', label: tr('Instalacja w WSL'), icon: <SquareTerminal /> },
  { id: 'disk', label: tr('Instalacja na dysk'), icon: <HardDrive /> },
  { id: 'partitions', label: tr('Partycje'), icon: <Layers /> }
]
const MANAGE: { id: PageId; label: string; icon: React.ReactNode }[] = [
  { id: 'distros', label: tr('Dystrybucje WSL'), icon: <Boxes /> },
  { id: 'bulk', label: tr('Zestawy pakietów'), icon: <PackagePlus /> },
  { id: 'cli', label: tr('Most CLI'), icon: <Cable /> },
  { id: 'plugins', label: tr('Pluginy'), icon: <Puzzle /> }
]
const BOTTOM: { id: PageId; label: string; icon: React.ReactNode }[] = [
  { id: 'themes', label: tr('Motywy'), icon: <Palette /> },
  { id: 'settings', label: tr('Ustawienia'), icon: <Settings /> }
]

function Item({ active, label, icon, soon, busy, onClick }: { active: boolean; label: string; icon: React.ReactNode; soon?: boolean; busy?: number | null; onClick(): void }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'no-drag flex h-10 w-full items-center gap-3 rounded-pill px-3.5 text-[13px] transition-colors [&_svg]:size-4 [&_svg]:shrink-0',
        active
          ? 'bg-sidebar-primary font-medium text-sidebar-primary-foreground [&_svg]:text-[var(--nav-icon,currentColor)]'
          : 'text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-foreground'
      )}
    >
      {icon}
      <span className="flex-1 truncate text-left">{label}</span>
      {busy != null && (
        <span className={cn('flex items-center gap-1 text-[11px] tabular-nums [&_svg]:!size-3', active ? 'opacity-80' : 'text-primary')}>
          <LoaderCircle className="animate-spin" />
          {busy >= 0 ? `${Math.round(busy)}%` : ''}
        </span>
      )}
      {soon && <span className="rounded-full bg-muted px-2 py-px font-mono text-[10px] text-muted-foreground">{tr('wkrótce')}</span>}
    </button>
  )
}

export function Sidebar({ page, onNavigate }: { page: PageId; onNavigate(p: PageId): void }) {
  const { plugins } = usePlugins()
  const views = enabledViews(plugins, 'global')
  // Postep trwajacych zadan przy stronach, do ktorych naleza (najmniejszy procent, gdy jest kilka).
  const busy: Record<string, number> = {}
  for (const t of useTasks()) {
    if (t.state !== 'running') continue
    const p = taskPage(t.kind)
    busy[p] = p in busy ? (busy[p] < 0 || t.percent < 0 ? -1 : Math.min(busy[p], t.percent)) : t.percent
  }
  return (
    <aside className="flex w-64 shrink-0 flex-col bg-sidebar">
      <div className="drag flex h-14 items-center gap-2.5 px-4 pt-2">
        <Logo className="size-8" />
        <span className="font-mono text-[14px] tracking-wide">OMNITUX</span>
      </div>
      <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 pt-3 pb-2">
        <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{tr('Instalacja')}</p>
        {MAIN.map((i) => (
          <Item key={i.id} active={page === i.id} label={i.label} icon={i.icon} soon={i.soon} busy={busy[i.id]} onClick={() => onNavigate(i.id)} />
        ))}
        <p className="px-2.5 pt-4 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{tr('Zarządzanie')}</p>
        {MANAGE.map((i) => (
          <Item key={i.id} active={page === i.id} label={i.label} icon={i.icon} busy={busy[i.id]} onClick={() => onNavigate(i.id)} />
        ))}
        {views.length > 0 && (
          <>
            <p className="px-2.5 pt-4 pb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{tr('Pluginy')}</p>
            {views.map(({ plugin, view }) => {
              const id = `plugin:${plugin.manifest.id}:${view.id}` as PageId
              return <Item key={id} active={page === id} label={view.title} icon={<PluginIcon name={plugin.manifest.icon} />} onClick={() => onNavigate(id)} />
            })}
          </>
        )}
      </nav>
      <div className="flex flex-col gap-1 p-3">
        {BOTTOM.map((i) => (
          <Item key={i.id} active={page === i.id} label={i.label} icon={i.icon} onClick={() => onNavigate(i.id)} />
        ))}
      </div>
    </aside>
  )
}
