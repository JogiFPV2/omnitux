import { useCallback, useEffect, useRef, useState } from 'react'
import { AppWindow, CircleAlert, CircleCheck, Download, LoaderCircle, RefreshCw, Search } from 'lucide-react'
import type { GuiStatus } from '../../../shared/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { X } from 'lucide-react'
import { DesktopSection } from './DesktopSection'
import { tr } from '@/lib/i18n'
import { JobBanner } from '@/components/layout'

function Check({ ok, title, text, action }: { ok: boolean; title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border p-3">
      {ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{text}</p>
      </div>
      {action}
    </div>
  )
}

/** Okno "GUI" dla dystrybucji: pelny pulpit (XFCE przez Pulpit zdalny) i pojedyncze aplikacje (WSLg). */
export function GuiDialog({ distro, onClose }: { distro: string; onClose(): void }) {
  const toast = useToast()
  const gui = window.omnitux.gui
  const [status, setStatus] = useState<GuiStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useState<{ id: number; title: string } | null>(null)
  const [output, setOutput] = useState('')
  const [query, setQuery] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const logRef = useRef<HTMLPreElement>(null)

  const load = useCallback(async () => {
    setStatus(null)
    setError(null)
    const res = await gui.status(distro)
    if (res.ok) setStatus(res.status)
    else setError(res.error)
  }, [distro, gui])

  useEffect(() => void load(), [load])

  useEffect(() => {
    if (!job) return
    const offOut = gui.onJobOutput((id, chunk) => id === job.id && setOutput((o) => (o + chunk).slice(-60000)))
    const offDone = gui.onJobDone((id, res) => {
      if (id !== job.id) return
      setJob(null)
      if (res.ok) toast.push('success', tr('{0}: gotowe', job.title))
      else toast.push('error', `${job.title}: ${res.error}`, 9000)
      load()
      setReloadKey((k) => k + 1)
    })
    return () => {
      offOut()
      offDone()
    }
  }, [job, gui, toast, load])

  useEffect(() => {
    logRef.current?.scrollTo(0, logRef.current.scrollHeight)
  }, [output])

  const [lastJob, setLastJob] = useState<number | null>(null)
  const startJob = async (title: string, start: () => Promise<number>) => {
    setOutput('')
    const id = await start()
    setJob({ id, title })
    setLastJob(id)
  }

  const apps = status?.apps.filter((a) => a.name.toLowerCase().includes(query.toLowerCase())) ?? []

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onMouseDown={() => !job && onClose()}>
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border bg-popover text-popover-foreground shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 px-5 pt-5">
          <div className="flex-1">
            <h2 className="font-semibold">{tr('GUI ·')}{' '}{distro}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{tr('Pełny pulpit Linuxa albo pojedyncze aplikacje w oknach Windows.')}</p>
          </div>
          <Button variant="ghost" size="icon" className="size-8" title={tr('Sprawdź ponownie')} disabled={!!job} onClick={load}>
            <RefreshCw />
          </Button>
          <button disabled={!!job} onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40">
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {!status && !error && (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              {tr('Sprawdzam dystrybucję…')}
            </div>
          )}

          {status && (
            <div className="grid gap-3">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{tr('Pełny pulpit')}</h3>
              <DesktopSection distro={distro} busy={!!job} startJob={startJob} reloadKey={reloadKey} />

              <h3 className="mt-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">{tr('Aplikacje GUI (WSLg)')}</h3>
              <Check
                ok={status.wslg}
                title="WSLg"
                text={status.wslg ? tr('Aplikacje Linuxa otwierają się w zwykłych oknach Windows.') : tr('Brak WSLg. Zaktualizuj WSL, potem zrestartuj WSL przyciskiem „Wyłącz wszystkie”.')}
                action={
                  !status.wslg && (
                    <Button size="sm" disabled={!!job} onClick={() => startJob(tr('Aktualizacja WSL'), () => gui.updateWsl())}>
                      <Download />
                      {tr('Zaktualizuj WSL')}
                    </Button>
                  )
                }
              />
              {status.wslg && (
                <>
                  {status.apps.length > 0 ? (
                    <>
                      <div className="relative">
                        <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('Szukaj w {0} aplikacjach', status.apps.length)} className="pl-9" />
                      </div>
                      <div className="grid max-h-56 grid-cols-2 gap-1 overflow-y-auto">
                        {apps.map((a) => (
                          <button
                            key={a.name}
                            onClick={() => toast.run(tr('Uruchamianie {0}…', a.name), tr('Uruchomiono {0}', a.name), () => gui.launchApp(distro, a.exec))}
                            className="flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-accent"
                          >
                            <AppWindow className="size-4 shrink-0 text-muted-foreground" />
                            <span className="truncate">{a.name}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <Check
                      ok={false}
                      title={tr('Brak aplikacji graficznych')}
                      text={tr('Zainstaluj podstawowy zestaw: edytor, menedżer plików i terminal.')}
                      action={
                        status.family !== 'other' && (
                          <Button size="sm" disabled={!!job} onClick={() => startJob(tr('Instalacja aplikacji'), () => gui.installApps(distro, status.family as 'debian' | 'arch'))}>
                            <Download />
                            {tr('Zainstaluj')}
                          </Button>
                        )
                      }
                    />
                  )}
                </>
              )}
            </div>
          )}

          {(job || output) && (
            <div className="mt-4">
              <JobBanner id={lastJob} className="mb-3" />
              <div className="mb-1.5 text-xs text-muted-foreground">{job ? tr('Dziennik: {0}', job.title) : tr('Dziennik ostatniej operacji')}</div>
              <pre ref={logRef} className="h-48 overflow-auto rounded-lg border bg-background p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                {output || '…'}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
