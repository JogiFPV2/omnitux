import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  Activity,
  Archive,
  Box,
  Boxes,
  Clock,
  Code,
  Container,
  Copy,
  Cpu,
  Database,
  Download,
  FileCode,
  FolderGit2,
  Gauge,
  GitBranch,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  ListChecks,
  Network,
  Package,
  Palette,
  Play,
  Plug,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  Server,
  Settings,
  Shield,
  Square,
  SquareTerminal,
  Terminal,
  Trash2,
  Upload,
  Usb,
  Wrench,
  Zap
} from 'lucide-react'
import type { InstalledPlugin, PluginAction, PluginView } from '../../../shared/plugins'
import { lang } from './i18n'

/** Ikony, ktore plugin moze wskazac nazwa (pole "icon" w manifest.json). */
const ICONS: Record<string, typeof Plug> = {
  activity: Activity,
  archive: Archive,
  box: Box,
  boxes: Boxes,
  clock: Clock,
  code: Code,
  container: Container,
  copy: Copy,
  cpu: Cpu,
  database: Database,
  download: Download,
  'file-code': FileCode,
  'folder-git': FolderGit2,
  gauge: Gauge,
  git: GitBranch,
  globe: Globe,
  'hard-drive': HardDrive,
  key: KeyRound,
  layers: Layers,
  list: ListChecks,
  network: Network,
  package: Package,
  palette: Palette,
  play: Play,
  plug: Plug,
  plus: Plus,
  power: Power,
  refresh: RefreshCw,
  reset: RotateCcw,
  save: Save,
  script: ScrollText,
  server: Server,
  settings: Settings,
  shield: Shield,
  stop: Square,
  terminal: SquareTerminal,
  shell: Terminal,
  trash: Trash2,
  upload: Upload,
  usb: Usb,
  wrench: Wrench,
  zap: Zap
}

export function PluginIcon({ name, className }: { name?: string; className?: string }) {
  const I = (name && ICONS[name]) || Plug
  return <I className={className} />
}

/** Tlumaczy teksty manifestu wg pola "locales" (jezyk interfejsu, potem angielski). */
function localize(p: InstalledPlugin): InstalledPlugin {
  const loc = p.manifest.locales
  if (lang === 'pl' || !loc) return p
  const d = { ...(loc.en ?? {}), ...(loc[lang] ?? {}) }
  const t = <T extends string | undefined>(x: T): T => (x && Object.prototype.hasOwnProperty.call(d, x) ? d[x] : x) as T
  const act = (a: PluginAction): PluginAction => ({ ...a, label: t(a.label), confirm: t(a.confirm), input: a.input && { ...a.input, label: t(a.input.label), placeholder: t(a.input.placeholder) } })
  const m = p.manifest
  return {
    ...p,
    manifest: {
      ...m,
      name: t(m.name),
      description: t(m.description),
      settings: m.settings?.map((s) => ({ ...s, label: t(s.label), hint: t(s.hint), options: s.options?.map((o) => ({ ...o, label: t(o.label) })) })),
      views: m.views.map((v) => ({
        ...v,
        title: t(v.title),
        description: t(v.description),
        list: v.list && { ...v.list, empty: t(v.list.empty), columns: v.list.columns.map((c) => ({ ...c, label: t(c.label) })) },
        actions: v.actions?.map(act),
        rowActions: v.rowActions?.map(act)
      }))
    }
  }
}

interface Ctx {
  plugins: InstalledPlugin[]
  reload(): Promise<void>
}
const PluginsCtx = createContext<Ctx>({ plugins: [], reload: async () => {} })

export function PluginsProvider({ children }: { children: ReactNode }) {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const reload = useCallback(async () => {
    try {
      setPlugins((await window.omnitux.plugins.list()).map(localize))
    } catch {
      setPlugins([])
    }
  }, [])
  useEffect(() => {
    reload()
  }, [reload])
  return <PluginsCtx.Provider value={{ plugins, reload }}>{children}</PluginsCtx.Provider>
}

export const usePlugins = () => useContext(PluginsCtx)

export interface ViewRef {
  plugin: InstalledPlugin
  view: PluginView
}

/** Widoki wlaczonych pluginow o danym zasiegu. */
export function enabledViews(plugins: InstalledPlugin[], scope: 'distro' | 'global'): ViewRef[] {
  return plugins.filter((p) => p.enabled).flatMap((p) => p.manifest.views.filter((v) => v.scope === scope).map((view) => ({ plugin: p, view })))
}
