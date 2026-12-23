import { useCallback, useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, Download, LoaderCircle, Power, RefreshCw } from 'lucide-react'
import type { WslReadiness } from '../../../shared/types'
import { Button } from './ui/button'
import { useToast } from './ui/toast'
import { TaskBanner } from './layout'
import { useTaskList } from '@/lib/tasks'
import { errText } from '@/lib/prefs'
import { formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'

export function useReadiness() {
  const [ready, setReady] = useState<WslReadiness | null>(null)
  const refresh = useCallback(async () => setReady(await window.omnitux.setup.readiness()), [])
  useEffect(() => void refresh(), [refresh])
  return { ready, refresh }
}

function Line({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <div className="flex items-center gap-2.5 py-1.5 text-sm">
      {ok === false ? <CircleAlert className="size-4 shrink-0 text-amber-500" /> : <CircleCheck className={ok ? 'size-4 shrink-0 text-emerald-500' : 'size-4 shrink-0 text-muted-foreground/50'} />}
      <span className="flex-1">{label}</span>
      <span className="text-right text-xs text-muted-foreground">{detail}</span>
    </div>
  )
}

/** Sprawdzenie przed startem i przycisk instalacji WSL. need/free: bajty dla wybranego ISO i folderu. */
export function ReadinessPanel({ ready, refresh, need, free, onInstalled }: { ready: WslReadiness | null; refresh(): Promise<void>; need?: number; free?: number | null; onInstalled?(): void }) {
  const toast = useToast()
  const [job, setJob] = useState<number | null>(null)
  const [checking, setChecking] = useState(false)
  const [restart, setRestart] = useState(false)
  const task = useTaskList((t) => t.id === job)[0]

  useEffect(() => {
    if (job === null) return
    return window.omnitux.gui.onJobDone((id, r) => {
      if (id !== job) return
      setJob(null)
      if (r.ok) {
        const reboot = !!(r as { reboot?: boolean }).reboot
        setRestart(reboot)
        toast.push('success', reboot ? tr('WSL zainstalowany. Uruchom komputer ponownie, żeby dokończyć.') : tr('WSL jest gotowy.'))
      } else toast.push('error', r.error, 12000)
      void refresh()
      onInstalled?.()
    })
  }, [job, toast, refresh, onInstalled])

  if (!ready)
    return (
      <div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin" />
        {tr('Sprawdzam komputer…')}
      </div>
    )

  const state = restart ? 'reboot' : ready.state
  const space = need && free != null ? free >= need : null
  const allOk = state === 'ready' && space !== false
  const text = {
    ready: tr('Komputer jest gotowy do instalacji.'),
    missing: tr('Na tym komputerze nie ma WSL. Zainstaluję je z aplikacji, bez terminala.'),
    outdated: tr('WSL jest za stare. Zaktualizuję je z aplikacji.'),
    reboot: tr('Uruchom komputer ponownie, żeby dokończyć instalację WSL.'),
    'no-virtualization': tr('Wirtualizacja jest wyłączona. Włącz ją w BIOS/UEFI (Intel VT-x albo AMD SVM), potem wróć tutaj.')
  }[state]

  const install = async () => {
    try {
      setJob(await window.omnitux.setup.installWsl())
    } catch (e) {
      toast.push('error', errText(e))
    }
  }
  const check = async () => {
    setChecking(true)
    await refresh()
    setChecking(false)
  }

  if (task) return <TaskBanner task={task} />
  return (
    <div className={allOk ? 'mb-4 rounded-2xl border px-4 py-2.5' : 'mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3'}>
      <div className="flex flex-wrap items-center gap-3">
        {allOk ? <CircleCheck className="size-4 shrink-0 text-emerald-500" /> : <CircleAlert className="size-4 shrink-0 text-amber-500" />}
        <p className="min-w-0 flex-1 text-sm">{state === 'ready' && space === false ? tr('Za mało miejsca na wybranym dysku.') : text}</p>
        {(state === 'missing' || state === 'outdated') && (
          <Button size="sm" onClick={install}>
            <Download />
            {state === 'missing' ? tr('Zainstaluj WSL') : tr('Zaktualizuj WSL')}
          </Button>
        )}
        {state === 'reboot' && (
          <Button size="sm" onClick={() => toast.run(tr('Uruchamiam ponownie…'), tr('Komputer uruchomi się ponownie za 5 sekund'), () => window.omnitux.setup.restart())}>
            <Power />
            {tr('Uruchom ponownie komputer')}
          </Button>
        )}
        <Button variant="ghost" size="icon" className="size-8" title={tr('Sprawdź ponownie')} onClick={check}>
          {checking ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
        </Button>
      </div>
      {(!allOk || need) && (
        <div className="mt-2 border-t pt-1.5">
          <Line ok={ready.virtualization} label={tr('Wirtualizacja')} detail={ready.virtualization === null ? tr('nie wiadomo') : ready.virtualization ? tr('włączona') : tr('wyłączona')} />
          <Line ok={!!ready.version} label="WSL" detail={ready.version ? tr('wersja {0}', ready.version) : tr('brak lub stara wersja')} />
          {need && free != null && <Line ok={space} label={tr('Miejsce na dysku')} detail={tr('potrzeba {0}, wolne {1}', formatBytes(need), formatBytes(free))} />}
        </div>
      )}
    </div>
  )
}
