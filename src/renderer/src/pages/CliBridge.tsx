import { useCallback, useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, LoaderCircle, Plus, RefreshCw, Search } from 'lucide-react'
import type { CliBridgeState, CliTool, WslDistro } from '../../../shared/types'
import { PageHeader } from '@/components/PageHeader'
import { Section } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { tr } from '@/lib/i18n'

const EXTRA_KEY = 'omnitux.cli.extra.v1'
const NAME_RE = /^[A-Za-z0-9._+-]+$/

function loadExtra(): string[] {
  try {
    return JSON.parse(localStorage.getItem(EXTRA_KEY) ?? '[]')
  } catch {
    return []
  }
}

/** Most CLI: narzedzia z WSL (claude, codex…) dostepne w Windows jak natywne polecenia. */
export function CliBridgePage() {
  const toast = useToast()
  const cli = window.omnitux.cli
  const [distros, setDistros] = useState<WslDistro[]>([])
  const [distro, setDistro] = useState<string | null>(null)
  const [state, setState] = useState<CliBridgeState | null>(null)
  const [tools, setTools] = useState<CliTool[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [extra, setExtra] = useState<string[]>(loadExtra)
  const [custom, setCustom] = useState('')

  const refreshState = useCallback(() => cli.state().then(setState), [cli])

  const scan = useCallback(async () => {
    if (!distro) return
    setScanning(true)
    const res = await cli.detect(distro, extra)
    setScanning(false)
    if (res.ok) {
      setTools(res.tools)
      setError(null)
    } else setError(res.error)
  }, [cli, distro, extra])

  useEffect(() => {
    refreshState()
    window.omnitux.wsl.list().then((r) => {
      if (!r.ok) return setError(r.error)
      setDistros(r.distros)
      setDistro((r.distros.find((d) => d.isDefault) ?? r.distros[0])?.name ?? null)
    })
  }, [refreshState])

  useEffect(() => {
    setTools(null)
    scan()
  }, [scan])

  const toggle = async (t: CliTool, on: boolean) => {
    const res = on
      ? await toast.run(tr('Udostępnianie {0}…', t.name), tr('{0} działa teraz w Windows', t.name), () => cli.share(t.name, t.distro))
      : await toast.run(tr('Wyłączanie {0}…', t.name), tr('{0} usunięty z Windows', t.name), () => cli.unshare(t.name))
    if (res.ok) {
      await refreshState()
      await scan()
    }
  }

  const addCustom = () => {
    const n = custom.trim()
    if (!NAME_RE.test(n)) return toast.push('error', tr('Podaj samą nazwę polecenia, np. „mytool”.'))
    const next = Array.from(new Set([...extra, n]))
    setExtra(next)
    try {
      localStorage.setItem(EXTRA_KEY, JSON.stringify(next))
    } catch {
      /* brak localStorage */
    }
    setCustom('')
  }

  return (
    <div>
      <PageHeader
        title={tr('Most CLI')}
        description={tr('Narzędzia zainstalowane w WSL (claude, codex, gemini…) działają w Windows jak zwykłe polecenia: w cmd, PowerShell, VS Code i innych programach.')}
        action={
          <Button variant="ghost" size="icon" className="size-8" title={tr('Szukaj ponownie')} onClick={scan} disabled={scanning}>
            <RefreshCw className={scanning ? 'animate-spin' : ''} />
          </Button>
        }
      />

      {state && (
        <div className="mb-8 flex items-center gap-3 rounded-2xl border bg-card p-4 text-sm">
          {state.inPath ? <CircleCheck className="size-5 shrink-0 text-emerald-500" /> : <CircleAlert className="size-5 shrink-0 text-amber-500" />}
          <div className="min-w-0 flex-1">
            <p className="font-medium">{state.inPath ? tr('Folder mostu jest w PATH') : tr('Folder mostu nie jest jeszcze w PATH')}</p>
            <p className="truncate font-mono text-xs text-muted-foreground" title={state.binDir}>
              {state.binDir}
            </p>
            {!state.inPath && <p className="mt-1 text-xs text-muted-foreground">{tr('Bez tego Windows nie znajdzie poleceń. Po dodaniu uruchom ponownie otwarte programy.')}</p>}
          </div>
          {!state.inPath && (
            <Button size="sm" onClick={() => toast.run(tr('Dodawanie do PATH…'), tr('Dodano. Uruchom ponownie terminale i edytory.'), () => cli.addToPath()).then(refreshState)}>
              {tr('Dodaj do PATH')}
            </Button>
          )}
        </div>
      )}

      <Section title={tr('Narzędzia')} count={tools?.length}>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{tr('Dystrybucja:')}</span>
        <select value={distro ?? ''} onChange={(e) => setDistro(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          {distros.length === 0 && <option value="">{tr('brak dystrybucji')}</option>}
          {distros.map((d) => (
            <option key={d.name} value={d.name}>
              {d.name}
            </option>
          ))}
        </select>
        <div className="flex-1" />
        <Input placeholder={tr('Inne polecenie, np. mytool')} value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addCustom()} className="h-8 w-56" />
        <Button variant="outline" size="sm" onClick={addCustom} disabled={!custom.trim()}>
          <Plus />
          {tr('Dodaj')}
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card">
        {error ? (
          <p className="p-5 font-mono text-xs whitespace-pre-wrap text-destructive">{error}</p>
        ) : tools === null ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {tr('Szukam narzędzi w')}{' '}{distro ?? 'WSL'}…
          </div>
        ) : tools.length === 0 ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <Search className="size-4" />
            {tr('Nie znaleziono znanych narzędzi w')}{' '}{distro}{tr('. Dodaj nazwę polecenia powyżej.')}
          </div>
        ) : (
          tools.map((t) => (
            <div key={t.name} className="flex items-center gap-3 border-b px-4 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-mono text-sm font-medium">{t.name}</p>
                  {t.shared && <Badge tone="success">{tr('w Windows')}</Badge>}
                  {!t.shared && t.sharedFrom && <Badge tone="warning">{tr('udostępniony z')}{' '}{t.sharedFrom}</Badge>}
                  {t.windowsConflict && <Badge tone="warning">{tr('jest też w Windows')}</Badge>}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground" title={t.path}>
                  {t.path}
                </p>
              </div>
              <Switch checked={t.shared} onChange={(v) => toggle(t, v)} />
            </div>
          ))
        )}
      </div>
      </Section>
      <p className="-mt-5 text-xs text-muted-foreground">
        {tr('Polecenie uruchamia się w WSL w bieżącym folderze Windows (np. C:\\projekt to /mnt/c/projekt). Gdy to samo polecenie jest też w Windows, wygrywa to, które jest wcześniej w PATH.')}
      </p>
    </div>
  )
}
