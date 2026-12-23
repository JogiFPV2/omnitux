import { useState, type ReactNode } from 'react'
import { Ban, Check, LoaderCircle, Square, TriangleAlert, X } from 'lucide-react'
import type { TaskInfo } from '../../../shared/types'
import { cn } from '@/lib/utils'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { formatEta, formatSpeed, useTask } from '@/lib/tasks'
import { tr } from '@/lib/i18n'

/**
 * Uklad A: sekcje z naglowkiem i cienka linia, listy w jednej ramce z liniami miedzy wierszami,
 * formularze w wierszach (opis po lewej, pola po prawej), aktywne zadanie jako zielona karta.
 */

export function Section({ title, count, action, children, className }: { title: ReactNode; count?: number; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mb-8', className)}>
      <div className="mb-3 flex items-center gap-2 border-b pb-2.5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
        <div className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  )
}

/** Ramka listy: wiersze oddzielone liniami. */
export function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('divide-y overflow-hidden rounded-2xl border bg-card', className)}>{children}</div>
}

export function Row({ children, className, onClick }: { children: ReactNode; className?: string; onClick?(): void }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-3 px-4 py-3', onClick && 'cursor-pointer hover:bg-accent/40', className)} onClick={onClick}>
      {children}
    </div>
  )
}

/** Wiersz formularza: numer lub ptaszek, tytul i opis po lewej, pola po prawej. */
export function FormSection({ n, done, title, description, children, last }: { n?: number; done?: boolean; title: string; description?: ReactNode; children: ReactNode; last?: boolean }) {
  return (
    <div className={cn('grid gap-4 py-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-8', !last && 'border-b')}>
      <div className="flex gap-3">
        {(n !== undefined || done) && (
          <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] tabular-nums', done ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground')}>
            {done ? <Check className="size-3.5" /> : n}
          </span>
        )}
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Cienki pasek postepu; percent < 0 = nieokreslony. */
export function ProgressBar({ percent, tone = 'primary', className }: { percent: number; tone?: 'primary' | 'danger' | 'muted'; className?: string }) {
  const indet = percent < 0
  return (
    <div className={cn('relative h-1 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-300',
          tone === 'danger' ? 'bg-destructive' : tone === 'muted' ? 'bg-muted-foreground/40' : 'bg-primary',
          indet && 'absolute w-1/3 animate-[omnitux-indet_1.2s_ease-in-out_infinite]'
        )}
        style={indet ? undefined : { width: `${Math.max(0, Math.min(100, percent))}%` }}
      />
    </div>
  )
}

/** Przycisk Anuluj dla zadania; przy ryzykownych pyta, nazywajac zadanie (domyslnie fokus na „Nie przerywaj”). */
export function CancelTaskButton({ task, size = 'sm', iconOnly }: { task: TaskInfo; size?: 'sm' | 'md'; iconOnly?: boolean }) {
  const [ask, setAsk] = useState(false)
  if (task.state !== 'running') return null
  const cancel = () => window.omnitux.tasks.cancel(task.id)
  const disabled = !task.cancellable
  return (
    <>
      {iconOnly ? (
        <Button variant="ghost" size="icon" className="size-7 text-destructive hover:bg-destructive/10 hover:text-destructive" title={disabled ? tr('Tego kroku nie da się przerwać') : tr('Przerwij')} disabled={disabled} onClick={(e) => { e.stopPropagation(); task.risky ? setAsk(true) : cancel() }}>
          <Square />
        </Button>
      ) : (
        <Button variant="outline" size={size} className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" title={disabled ? tr('Tego kroku nie da się przerwać') : undefined} disabled={disabled} onClick={() => (task.risky ? setAsk(true) : cancel())}>
          <Ban />
          {tr('Anuluj')}
        </Button>
      )}
      {ask && (
        <Dialog
          open
          onClose={() => setAsk(false)}
          title={tr('Przerwać „{0}”?', task.title)}
          description={tr('Przerwanie w trakcie może zostawić dysk lub system w połowie zmian. Potem trzeba będzie to posprzątać ręcznie.')}
          footer={
            <>
              <Button variant="outline" autoFocus onClick={() => setAsk(false)}>
                {tr('Nie przerywaj')}
              </Button>
              <Button variant="destructive" onClick={() => { setAsk(false); cancel() }}>
                {tr('Przerwij')}
              </Button>
            </>
          }
        />
      )}
    </>
  )
}

function TaskIcon({ t }: { t: TaskInfo }) {
  if (t.state === 'running') return <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" />
  if (t.state === 'done') return <Check className="size-4 shrink-0 text-primary" />
  if (t.state === 'cancelled') return <Ban className="size-4 shrink-0 text-muted-foreground" />
  return <TriangleAlert className="size-4 shrink-0 text-destructive" />
}

function stateText(t: TaskInfo) {
  if (t.state === 'done') return tr('Zakończono')
  if (t.state === 'cancelled') return tr('Anulowano')
  if (t.state === 'failed') return t.error || tr('Błąd')
  return [t.step, t.detail, formatSpeed(t.speed), formatEta(t)].filter(Boolean).join(' · ')
}

/** Zielona karta aktywnego zadania: tytul, krok, cienki pasek i Anuluj. */
export function TaskBanner({ task, className }: { task: TaskInfo; className?: string }) {
  const failed = task.state === 'failed'
  return (
    <div className={cn('mb-6 rounded-2xl border px-4 py-3', failed ? 'border-destructive/30 bg-destructive/5' : 'border-primary/25 bg-primary/[0.06]', className)}>
      <div className="flex items-center gap-3">
        <TaskIcon t={task} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{task.title}</p>
          <p className={cn('truncate text-xs', failed ? 'text-destructive' : 'text-muted-foreground')}>{stateText(task) || tr('Trwa…')}</p>
        </div>
        {task.state === 'running' && task.percent >= 0 && <span className="text-xs tabular-nums text-muted-foreground">{Math.round(task.percent)}%</span>}
        {task.state === 'running' ? (
          <CancelTaskButton task={task} />
        ) : (
          <Button variant="ghost" size="icon" className="size-7" title={tr('Ukryj')} onClick={() => window.omnitux.tasks.dismiss(task.id)}>
            <X />
          </Button>
        )}
      </div>
      {task.state === 'running' && <ProgressBar percent={task.percent} className="mt-2.5" />}
    </div>
  )
}

/** Stopka przyklejona do dolu strony: krok, pasek i Anuluj (do formularzy instalacji). */
export function ProgressFooter({ task }: { task: TaskInfo }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-8 mt-6 border-t bg-background/95 px-8 py-3 backdrop-blur">
      <div className="flex items-center gap-3">
        <TaskIcon t={task} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <p className="truncate text-sm font-medium">{task.state === 'running' ? task.step || task.title : task.title}</p>
            <p className={cn('truncate text-xs', task.state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{task.state === 'running' ? [task.detail, formatSpeed(task.speed)].filter(Boolean).join(' · ') : stateText(task)}</p>
            <div className="flex-1" />
            {task.state === 'running' && task.percent >= 0 && <span className="text-xs tabular-nums text-muted-foreground">{Math.round(task.percent)}%</span>}
          </div>
          {task.state === 'running' && <ProgressBar percent={task.percent} className="mt-2" />}
        </div>
        {task.state === 'running' ? (
          <CancelTaskButton task={task} />
        ) : (
          <Button variant="ghost" size="icon" className="size-7" title={tr('Ukryj')} onClick={() => window.omnitux.tasks.dismiss(task.id)}>
            <X />
          </Button>
        )}
      </div>
    </div>
  )
}

/** Malutki pasek zadania w wierszu listy (np. eksport w zwinietej karcie). */
export function MiniTask({ task }: { task: TaskInfo }) {
  return (
    <div className="flex min-w-0 items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <TaskIcon t={task} />
      <span className={cn('truncate text-xs', task.state === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
        {task.state === 'running' ? `${task.title}${task.percent >= 0 ? ` ${Math.round(task.percent)}%` : ''}` : stateText(task)}
      </span>
      {task.state === 'running' && <ProgressBar percent={task.percent} className="w-28 shrink-0" />}
      <CancelTaskButton task={task} iconOnly />
    </div>
  )
}

/** Wiersz strefy niebezpiecznej: czerwona linia nad nim, opis i przycisk. */
export function DangerRow({ text, children }: { text: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-destructive/40 pt-4">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{text}</p>
      {children}
    </div>
  )
}

/** Wiersz akcji w rozwinietej karcie: ikona, nazwa i opcjonalna informacja po prawej. */
export function ActionItem({ icon, label, hint, hintTone, onClick, disabled, danger }: { icon: ReactNode; label: string; hint?: ReactNode; hintTone?: 'warning' | 'muted'; onClick(): void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn('flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-45 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground', danger && 'text-destructive [&>svg]:text-destructive')}
    >
      {icon}
      {/* Etykieta ma pierwszeństwo przed podpowiedzią: przycinamy podpowiedź, nie nazwę akcji. */}
      <span className={cn('min-w-0 truncate', hint ? 'shrink-0' : 'flex-1')}>{label}</span>
      {hint && <span className={cn('min-w-0 flex-1 truncate text-right text-[11px]', hintTone === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>{hint}</span>}
    </button>
  )
}

export function ActionGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 px-2 py-1 md:border-l md:first:border-l-0">
      <p className="px-2 pb-1 text-xs text-muted-foreground">{title}</p>
      {children}
    </div>
  )
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="min-w-0 px-4 py-2.5">
      <p className="truncate text-sm font-medium">{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{label}</p>
    </div>
  )
}

/** Karta zadania po numerze zadania (gdy strona zna tylko numer z IPC). */
export function JobBanner({ id, className }: { id: number | null | undefined; className?: string }) {
  const t = useTask(id)
  return t ? <TaskBanner task={t} className={className} /> : null
}
