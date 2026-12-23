import { ArrowUpCircle, ExternalLink } from 'lucide-react'
import { Button } from './ui/button'
import { useToast } from './ui/toast'
import { TaskBanner } from './layout'
import { useTaskList } from '@/lib/tasks'
import { useUpdates } from '@/lib/updates'
import { errText } from '@/lib/prefs'
import { formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'

/** Karta nowej wersji: pobranie, sprawdzenie sumy i instalacja jednym przyciskiem. */
export function UpdateBanner() {
  const toast = useToast()
  const { update } = useUpdates()
  const task = useTaskList((t) => t.kind === 'app-update')[0]
  if (task) return <TaskBanner task={task} />
  if (!update) return null
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-4 py-3">
      <ArrowUpCircle className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{update.test ? tr('Nowa wersja testowa: {0}', update.version) : tr('Nowa wersja: {0}', update.version)}</p>
        <p className="text-xs text-muted-foreground">{tr('Pobierze {0}, sprawdzi sumę kontrolną i uruchomi aplikację ponownie.', formatBytes(update.sizeBytes))}</p>
      </div>
      <Button variant="ghost" size="sm" onClick={() => window.omnitux.openExternal(update.url)}>
        <ExternalLink />
        {tr('Co nowego')}
      </Button>
      <Button size="sm" onClick={() => window.omnitux.updates.install().catch((e) => toast.push('error', errText(e), 9000))}>
        {tr('Zaktualizuj')}
      </Button>
    </div>
  )
}
