import { useEffect, useState, type ReactNode } from 'react'
import { announcePage } from '@/lib/page'
import { Moon, Sun } from 'lucide-react'
import { Sidebar, type PageId } from './components/Sidebar'
import { Button } from './components/ui/button'
import { useTheme } from './lib/theme-context'
import { useSystemInfo } from './lib/system'
import { HomePage } from './pages/Home'
import { WslPage } from './pages/Wsl'
import { DownloadPage } from './pages/Download'
import type { IsoFile } from '../../shared/types'
import { DiskPage } from './pages/Disk'
import { PartitionsPage } from './pages/Partitions'
import { ThemesPage } from './pages/Themes'
import { SettingsPage } from './pages/Settings'
import { DistrosPage } from './pages/Distros'
import { BulkPage } from './pages/Bulk'
import { PluginsPage, PluginSettingsDialog } from './pages/Plugins'
import { PluginView } from './pages/PluginView'
import { CliBridgePage } from './pages/CliBridge'
import { usePlugins } from './lib/plugins'
import { usePluginBar } from './lib/pluginbar'
import { PluginBar } from './components/PluginBar'
import { ErrorBoundary } from './components/ErrorBoundary'
import { tr } from '@/lib/i18n'

const TITLES: Record<string, string> = {
  home: tr('Start'),
  download: tr('Pobierz dystrybucję'),
  wsl: tr('Instalacja w WSL'),
  disk: tr('Instalacja na dysk'),
  partitions: tr('Partycje'),
  distros: tr('Dystrybucje WSL'),
  bulk: tr('Zestawy pakietów'),
  plugins: tr('Pluginy'),
  cli: tr('Most CLI'),
  themes: tr('Motywy'),
  settings: tr('Ustawienia')
}

const KEEP_ALIVE: string[] = ['download', 'wsl', 'disk', 'partitions', 'bulk']

export default function App() {
  const [page, setPage] = useState<PageId>('home')
  const [handoffIso, setHandoffIso] = useState<IsoFile | null>(null)
  const [bulkDistro, setBulkDistro] = useState<string | null>(null)
  const { isDark, setMode } = useTheme()
  const system = useSystemInfo()
  const { plugins } = usePlugins()
  const [settingsFor, setSettingsFor] = useState<string | null>(null)
  // Strony widokow pluginow maja id "plugin:<plugin>:<widok>".
  const pluginPage = page.startsWith('plugin:') ? page.split(':') : null
  const pagePlugin = pluginPage ? plugins.find((p) => p.manifest.id === pluginPage[1]) : undefined
  const pageView = pagePlugin?.manifest.views.find((v) => v.id === pluginPage![2])
  const settingsPlugin = plugins.find((p) => p.manifest.id === settingsFor)
  const { bar } = usePluginBar()
  const pluginBar = <PluginBar onNavigate={setPage} onSettings={setSettingsFor} />
  // Strony z dlugimi zadaniami zostaja zamontowane po pierwszym otwarciu: zmiana zakladki nie gubi
  // formularza, postepu ani dalszych krokow (np. doinstalowania pakietow po instalacji w WSL).
  const [kept, setKept] = useState<string[]>([])
  useEffect(() => {
    if (KEEP_ALIVE.includes(page) && !kept.includes(page)) setKept((k) => [...k, page])
  }, [page, kept])
  useEffect(() => void announcePage(page), [page])
  const keep = (id: PageId, el: ReactNode) =>
    (page === id || kept.includes(id)) && (
      <div key={id} hidden={page !== id}>
        {el}
      </div>
    )

  return (
    <div className="flex h-full">
      <Sidebar page={page} onNavigate={setPage} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Pasek tytulu: przeciaganie okna; po prawej sa systemowe przyciski Windows (titleBarOverlay). */}
        <header className="drag flex h-10 shrink-0 items-center gap-2 border-b pr-[150px] pl-5">
          <span className="text-xs text-muted-foreground">{TITLES[page] ?? pageView?.title ?? ''}</span>
          <div className="flex-1" />
          <Button
            variant="ghost"
            size="icon"
            className="no-drag size-7"
            title={isDark ? tr('Tryb jasny') : tr('Tryb ciemny')}
            onClick={() => setMode(isDark ? 'light' : 'dark')}
          >
            {isDark ? <Sun /> : <Moon />}
          </Button>
        </header>
        {bar.position === 'top' && pluginBar}
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-5xl px-8 py-8">
            <ErrorBoundary resetKey={page}>
            {page === 'home' && <HomePage system={system} onNavigate={setPage} />}
            {keep('download', <DownloadPage onUse={(f) => { setHandoffIso(f); setPage('wsl') }} />)}
            {keep('wsl', <WslPage initialIso={handoffIso} onIsoTaken={() => setHandoffIso(null)} onWslChanged={system.refresh} />)}
            {keep('disk', <DiskPage system={system.info} />)}
            {keep('partitions', <PartitionsPage />)}
            {page === 'distros' && <DistrosPage onBulk={(d) => { setBulkDistro(d); setPage('bulk') }} />}
            {keep('bulk', <BulkPage initialDistro={bulkDistro} />)}
            {page === 'plugins' && <PluginsPage onOpenView={(p, v) => setPage(`plugin:${p}:${v}`)} />}
            {page === 'cli' && <CliBridgePage />}
            {pluginPage &&
              (pagePlugin && pageView && pagePlugin.enabled ? (
                <PluginView key={page} plugin={pagePlugin} view={pageView} distro={null} onSettings={pagePlugin.manifest.settings?.length ? () => setSettingsFor(pagePlugin.manifest.id) : undefined} />
              ) : (
                <p className="text-sm text-muted-foreground">{tr('Ten plugin jest wyłączony albo został usunięty.')}</p>
              ))}
            {page === 'themes' && <ThemesPage />}
            {page === 'settings' && <SettingsPage system={system.info} />}
            </ErrorBoundary>
          </div>
        </main>
        {bar.position === 'bottom' && pluginBar}
        {settingsPlugin && <PluginSettingsDialog plugin={settingsPlugin} onClose={() => setSettingsFor(null)} />}
      </div>
    </div>
  )
}
