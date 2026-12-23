import { ArrowRight, Boxes, CircleCheck, CircleAlert, HardDrive, RefreshCw, SquareTerminal } from 'lucide-react'
import type { SystemInfo } from '../../../shared/types'
import type { PageId } from '@/components/Sidebar'
import { PageHeader } from '@/components/PageHeader'
import { Section, TaskBanner } from '@/components/layout'
import { UpdateBanner } from '@/components/UpdateBanner'
import { useTaskList } from '@/lib/tasks'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { tr } from '@/lib/i18n'

/** Kafel w kolorze z palety motywu (chart-2..4): ikona w kole, strzalka w czarnym kolku, tytul mono na dole. */
function ActionCard({ icon, title, text, tone, onClick }: { icon: React.ReactNode; title: string; text: string; tone: string; onClick(): void }) {
  return (
    <button
      onClick={onClick}
      style={{ background: `var(--${tone})` }}
      className="group relative flex min-h-56 flex-col rounded-2xl p-5 text-left text-[#1d1d1b] transition-[transform,border-radius] duration-300 hover:-translate-y-1 hover:rounded-[calc(var(--radius)+16px)] active:scale-[0.98]"
    >
      <div className="flex size-12 items-center justify-center rounded-full bg-black/10 [&_svg]:size-5">{icon}</div>
      <span className="absolute top-5 right-5 flex size-9 items-center justify-center rounded-full bg-[#1d1d1b] text-[#f3f2ee] transition-transform group-hover:-rotate-45">
        <ArrowRight className="size-4" />
      </span>
      <div className="mt-auto flex items-center gap-2 pt-6">
        <h3 className="font-mono text-[19px] leading-tight tracking-[-0.01em]">{title}</h3>
      </div>
      <p className="mt-1.5 text-sm leading-snug opacity-70">{text}</p>
    </button>
  )
}

function Status({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <div className="flex items-center gap-3 py-2.5">
      {ok === null ? (
        <span className="size-4 animate-pulse rounded-full bg-muted" />
      ) : ok ? (
        <CircleCheck className="size-4 text-emerald-500" />
      ) : (
        <CircleAlert className="size-4 text-amber-500" />
      )}
      <span className="flex-1 text-sm">{label}</span>
      <span className="text-xs text-muted-foreground">{detail}</span>
    </div>
  )
}

export function HomePage({ system, onNavigate }: { system: { info: SystemInfo | null; refresh(): void }; onNavigate(p: PageId): void }) {
  const info = system.info
  const tasks = useTaskList((t) => t.kind !== 'app-update')
  return (
    <>
      <PageHeader title={tr('Zainstaluj Linuxa z pliku ISO')} description={tr('Wybierz obraz ISO i zdecyduj, gdzie ma trafić system.')} />
      <UpdateBanner />
      {info && info.platform === 'win32' && !info.wsl.installed && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
          <CircleAlert className="size-4 shrink-0 text-amber-500" />
          <p className="min-w-0 flex-1">{tr('Na tym komputerze nie ma WSL. Zainstaluję je z aplikacji, bez terminala.')}</p>
          <Button size="sm" onClick={() => onNavigate('wsl')}>{tr('Przejdź do instalacji WSL')}</Button>
        </div>
      )}
      {tasks.length > 0 && (
        <Section title={tr('Trwające zadania')} count={tasks.filter((t) => t.state === 'running').length}>
          {tasks.map((t) => (
            <TaskBanner key={t.id} task={t} className="mb-2" />
          ))}
        </Section>
      )}
      <div className="grid gap-4 md:grid-cols-3">
        <ActionCard icon={<SquareTerminal />} title={tr('Instalacja w WSL')} text={tr('Uruchamiaj Linuxa w Windows, bez restartu i bez zmian na dyskach.')} tone="chart-2" onClick={() => onNavigate('wsl')} />
        <ActionCard icon={<HardDrive />} title={tr('Instalacja na dysk')} text={tr('Pełna instalacja na osobnym dysku fizycznym, z kontami i bootloaderem.')} tone="chart-3" onClick={() => onNavigate('disk')} />
        <ActionCard icon={<Boxes />} title={tr('Dystrybucje WSL')} text={tr('Uruchamiaj, kopiuj, eksportuj i przeglądaj pliki zainstalowanych systemów.')} tone="chart-4" onClick={() => onNavigate('distros')} />
      </div>

      <div className="mt-6 grid gap-4 md:grid-cols-[1fr_280px]">
        <Card>
          <CardHeader
            title={tr('Gotowość systemu')}
            description={tr('Te warunki są potrzebne do instalacji.')}
            action={
              <Button variant="ghost" size="icon" className="size-8" title={tr('Sprawdź ponownie')} onClick={system.refresh}>
                <RefreshCw />
              </Button>
            }
          />
          <CardBody className="divide-y pb-2">
            <Status ok={info ? info.platform === 'win32' : null} label={tr('System Windows')} detail={info ? `${info.windowsName}${info.windowsBuild ? tr(' · kompilacja {0}', info.windowsBuild) : ''}` : tr('sprawdzanie…')} />
            <Status ok={info ? info.isAdmin : null} label={tr('Uprawnienia administratora')} detail={info ? (info.isAdmin ? tr('tak') : tr('uruchom jako administrator')) : tr('sprawdzanie…')} />
            <Status ok={info ? info.wsl.installed : null} label="WSL" detail={info ? (info.wsl.installed ? tr('wersja {0}', info.wsl.version ?? '?') : tr('brak lub stara wersja')) : tr('sprawdzanie…')} />
            <Status ok={info ? info.wsl.supportsMount : null} label={tr('Montowanie dysków w WSL')} detail={info ? (info.wsl.supportsMount ? tr('dostępne') : tr('wymaga WSL ze Sklepu Microsoft')) : tr('sprawdzanie…')} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={tr('Obsługiwane systemy')} description={tr('W pierwszej kolejności')} />
          <CardBody className="flex flex-wrap gap-1.5">
            {['Ubuntu', 'Kubuntu', 'Linux Mint', 'Pop!_OS', 'Debian', 'Arch Linux', 'Manjaro', 'EndeavourOS'].map((d) => (
              <Badge key={d}>{d}</Badge>
            ))}
            <p className="mt-2 text-xs text-muted-foreground">{tr('Dystrybucje oparte na Ubuntu, Debianie i Archu. Kolejne rodziny dojdą później.')}</p>
          </CardBody>
        </Card>
      </div>
    </>
  )
}
