import { useCallback, useEffect, useState } from 'react'
import { AppWindow, Copy, ScrollText, Download, LoaderCircle, Maximize, Monitor, MonitorOff, MonitorSmartphone, PanelTop, Play, ScreenShare } from 'lucide-react'
import type { DesktopEnv, DesktopMode, DesktopStatus, DesktopTool } from '../../../shared/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useToast } from '@/components/ui/toast'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

export const DESKTOPS: { id: DesktopEnv; label: string; wayland?: boolean }[] = [
  { id: 'kde', label: 'KDE Plasma' },
  { id: 'xfce', label: 'XFCE' },
  { id: 'gnome', label: 'GNOME (X11)' },
  { id: 'mate', label: 'MATE' },
  { id: 'cinnamon', label: 'Cinnamon' },
  { id: 'lxqt', label: 'LXQt' },
  { id: 'budgie', label: 'Budgie' },
  { id: 'lxde', label: 'LXDE' },
  { id: 'i3', label: 'i3' },
  { id: 'openbox', label: 'Openbox' },
  { id: 'enlightenment', label: 'Enlightenment' },
  { id: 'kde-wayland', label: 'KDE Plasma (Wayland)', wayland: true },
  { id: 'gnome-wayland', label: 'GNOME (Wayland)', wayland: true },
  { id: 'cosmic', label: 'COSMIC', wayland: true },
  { id: 'niri', label: 'niri', wayland: true },
  { id: 'hyprland', label: 'Hyprland', wayland: true },
  { id: 'sway', label: 'Sway', wayland: true },
  { id: 'wayfire', label: 'Wayfire', wayland: true },
  { id: 'labwc', label: 'labwc', wayland: true },
  { id: 'river', label: 'river', wayland: true }
]
export const isWayland = (id: DesktopEnv | null) => !!id && (id.startsWith('session:w:') || !!DESKTOPS.find((d) => d.id === id)?.wayland)

/** Znane pulpity plus wykryte z plikow sesji w dystrybucji (np. wlasny pulpit dystrybucji). */
export function DesktopOptions({ ids, labels = {} }: { ids: DesktopEnv[]; labels?: Record<string, string> }) {
  const found = ids.filter((id) => id.startsWith('session:')).map((id) => ({ id, label: labels[id] ?? id.replace(/^session:[wx]:|\.desktop$/g, ''), wayland: id.startsWith('session:w:') }))
  const all = [...DESKTOPS.filter((d) => ids.includes(d.id)), ...found]
  const x11 = all.filter((d) => !d.wayland)
  const wl = all.filter((d) => d.wayland)
  return (
    <>
      {x11.length > 0 && (
        <optgroup label="X11">
          {x11.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </optgroup>
      )}
      {wl.length > 0 && (
        <optgroup label={tr('Wayland (okno WSLg)')}>
          {wl.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </optgroup>
      )}
    </>
  )
}

const MODES: { id: DesktopMode; label: string; icon: typeof Monitor; text: string; tool: DesktopTool }[] = [
  { id: 'window', label: tr('Okno'), icon: AppWindow, text: tr('Pulpit w oknie TigerVNC (jak Win-KeX). Okno można zmieniać, pulpit dopasuje rozmiar.'), tool: 'vnc' },
  { id: 'fullscreen', label: tr('Pełny ekran'), icon: Maximize, text: tr('To samo co Okno, ale na cały ekran. Wyjście z pełnego ekranu: klawisz F8, potem menu.'), tool: 'vnc' },
  { id: 'seamless', label: tr('Bezszwowy'), icon: PanelTop, text: tr('Panel Linuxa nad pulpitem Windows, aplikacje w zwykłych oknach (VcXsrv, jak Win-KeX). Działa z XFCE, LXQt i MATE. Za pierwszym razem pobierze VcXsrv (ok. 40 MB) i doda regułę zapory tylko dla sieci WSL.'), tool: 'seamless' },
  { id: 'wslg', label: 'WSLg', icon: MonitorSmartphone, text: tr('Pulpit w jednym oknie WSLg (Xwayland). Bez dodatkowych programów w Windows. Tryb eksperymentalny.'), tool: 'wslg' },
  { id: 'rdp', label: tr('Pulpit zdalny'), icon: ScreenShare, text: tr('Pulpit zdalny Windows (xrdp). Logowanie hasłem z Linuxa. Tylko Debian i Ubuntu.'), tool: 'rdp' }
]

const TOOL_LABEL: Record<DesktopTool, string> = { vnc: tr('serwer VNC (TigerVNC)'), wslg: 'Xwayland', rdp: tr('serwer xrdp'), seamless: tr('dbus-x11 i xset'), wayland: 'dbus-x11' }

const SIZES = [
  { id: 'screen', label: tr('Jak ekran') },
  { id: '1280x720', label: '1280 × 720' },
  { id: '1600x900', label: '1600 × 900' },
  { id: '1920x1080', label: '1920 × 1080' },
  { id: '2560x1440', label: '2560 × 1440' },
  { id: '3440x1440', label: '3440 × 1440' },
  { id: '3840x2160', label: '3840 × 2160' }
]

/** Szerokosc i wysokosc pulpitu w pikselach. Okno WSLg ma pasek tytulu i nie moze wyjsc poza ekran ani pod pasek zadan. */
export function desktopSize(size: string | undefined, mode: DesktopMode): [number, number] {
  const m = size?.match(/^(\d+)x(\d+)$/)
  if (m) return [Number(m[1]), Number(m[2])]
  const s = window.screen
  const dpr = window.devicePixelRatio
  if (mode !== 'wslg') return [Math.round(s.width * dpr), Math.round(s.height * dpr)]
  // WSLg skaluje okna tylko calkowicie (100%, 200%…).
  const k = dpr / Math.max(1, Math.floor(dpr))
  return [Math.round(s.availWidth * k) - 16, Math.round(s.availHeight * k) - 48]
}

const KEY = 'omnitux.desktop.v1'
type Prefs = Record<string, { mode: DesktopMode; desktop: DesktopEnv; size: string; label?: string }>
function loadPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')
  } catch {
    return {}
  }
}

/** Ostatnio wybrany tryb i pulpit dla dystrybucji (przycisk GUI uruchamia je od razu). */
export function lastDesktop(distro: string) {
  return loadPrefs()[distro] ?? null
}

const selectCls = 'h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

/** Dwa pola na wlasna rozdzielczosc. Zapisuje dopiero sensowne wartosci (800x600 do 7680x4320). */
function CustomSize({ size, onChange }: { size: string; onChange(size: string): void }) {
  const [v, setV] = useState(() => size.split('x'))
  const commit = () => {
    const w = Math.max(800, Math.min(7680, Math.round(Number(v[0])) || 1600))
    const h = Math.max(600, Math.min(4320, Math.round(Number(v[1])) || 900))
    setV([String(w), String(h)])
    onChange(`${w}x${h}`)
  }
  const field = (i: 0 | 1, label: string) => (
    <input
      className={cn(selectCls, 'w-20')}
      inputMode="numeric"
      aria-label={label}
      value={v[i]}
      onChange={(e) => {
        const t = e.target.value.replace(/\D/g, '').slice(0, 4)
        setV(i ? [v[0], t] : [t, v[1]])
      }}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  )
  return (
    <span className="flex items-center gap-1.5">
      {field(0, tr('Szerokość'))}
      <span className="text-muted-foreground">×</span>
      {field(1, tr('Wysokość'))}
    </span>
  )
}

/** Wybor pulpitu (KDE, XFCE…) i sposobu wyswietlania (Okno, Pelny ekran, WSLg, Pulpit zdalny). */
export function DesktopSection({ distro, busy, startJob, reloadKey }: { distro: string; busy: boolean; startJob(title: string, start: () => Promise<number>): void; reloadKey: number }) {
  const toast = useToast()
  const gui = window.omnitux.gui
  const [st, setSt] = useState<DesktopStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const saved = loadPrefs()[distro]
  const [mode, setMode] = useState<DesktopMode>(saved?.mode ?? 'window')
  const [desktop, setDesktop] = useState<DesktopEnv | null>(saved?.desktop ?? null)
  const [toInstall, setToInstall] = useState<DesktopEnv>('xfce')
  const [size, setSize] = useState(saved?.size ?? 'screen')
  const [custom, setCustom] = useState(!SIZES.some((s) => s.id === (saved?.size ?? 'screen')))
  const [starting, setStarting] = useState(false)
  const [log, setLog] = useState<string | null>(null)
  // Pulpit, ktory wlasnie instalujemy: po instalacji wybieramy go od razu.
  const [installing, setInstalling] = useState<DesktopEnv | null>(null)
  const [justInstalled, setJustInstalled] = useState<DesktopEnv | null>(null)

  const load = useCallback(async () => {
    const r = await gui.desktopStatus(distro)
    if (r.ok) {
      setSt(r.status)
      setError(null)
      setDesktop((d) => (d && r.status.desktops.includes(d) ? d : (r.status.preferred ?? r.status.desktops[0] ?? null)))
      setInstalling((inst) => {
        if (inst && r.status.desktops.includes(inst)) {
          setDesktop(inst)
          setJustInstalled(inst)
          return null
        }
        return inst
      })
    } else setError(r.error)
  }, [gui, distro])

  useEffect(() => void load(), [load, reloadKey])

  useEffect(() => {
    if (!desktop) return
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), [distro]: { mode: isWayland(desktop) ? 'wslg' : mode, desktop, size, label: st?.sessionLabels?.[desktop] } }))
    } catch {
      /* brak localStorage */
    }
  }, [distro, mode, desktop, size, st])

  if (error) return <p className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>
  if (!st)
    return (
      <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {tr('Sprawdzam pulpity…')}
      </div>
    )

  const wl = isWayland(desktop)
  const effMode: DesktopMode = wl ? 'wslg' : mode
  const m = MODES.find((x) => x.id === effMode)!
  const tool: DesktopTool = wl ? 'wayland' : m.tool
  const fam = st.family === 'other' ? null : st.family
  const toolOk = st.tools[tool]
  const rdpArch = tool === 'rdp' && st.family !== 'debian'
  const wslgMissing = (tool === 'wslg' || tool === 'wayland') && !st.wslg
  const seamlessBad = effMode === 'seamless' && !!desktop && !['xfce', 'lxqt', 'mate'].includes(desktop)
  const running = st.running
  const notInstalled = DESKTOPS.filter((d) => !st.desktops.includes(d.id))
  const pickInstall = notInstalled.some((d) => d.id === toInstall) ? toInstall : (notInstalled[0]?.id ?? toInstall)

  const start = async () => {
    if (!desktop) return
    setStarting(true)
    const [w, h] = desktopSize(size, effMode)
    const r = await toast.run(tr('Uruchamianie pulpitu ({0})…', m.label), effMode === 'wslg' ? tr('Pulpit otwiera się w oknie WSLg') : effMode === 'rdp' ? tr('Otwieram Pulpit zdalny') : tr('Otwieram TigerVNC Viewer'), () => gui.startDesktop(distro, effMode, desktop, w, h))
    setStarting(false)
    if (r.ok) load()
  }

  return (
    <div className="grid gap-3 rounded-lg border p-3">
      {/* Tryb */}
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {MODES.map((x) => (
          <button
            key={x.id}
            onClick={() => setMode(x.id)}
            disabled={wl && x.id !== 'wslg'}
            className={cn('flex flex-col items-center gap-1 rounded-md border px-2 py-2.5 text-xs disabled:pointer-events-none disabled:opacity-35', effMode === x.id ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}
          >
            <x.icon className="size-4" />
            {x.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{wl ? tr('Pulpit Wayland uruchamia się jako jedno okno WSLg (kompozytor zagnieżdżony). Pozostałe tryby działają tylko z pulpitami X11. Tryb eksperymentalny.') : m.text}</p>

      {/* Pulpit i rozdzielczosc */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{tr('Pulpit:')}</span>
        {st.desktops.length > 0 ? (
          <select className={selectCls} value={desktop ?? ''} onChange={(e) => setDesktop(e.target.value as DesktopEnv)}>
            <DesktopOptions ids={st.desktops} labels={st.sessionLabels} />
          </select>
        ) : (
          <Badge tone="warning">{tr('brak zainstalowanego pulpitu')}</Badge>
        )}
        {(effMode === 'window' || effMode === 'wslg' || effMode === 'fullscreen') && (
          <>
            <span className="ml-2 text-muted-foreground">{tr('Rozmiar:')}</span>
            <select
              className={selectCls}
              value={custom ? 'custom' : size}
              onChange={(e) => {
                const own = e.target.value === 'custom'
                setCustom(own)
                setSize(own ? desktopSize(size, effMode).join('x') : e.target.value)
              }}
            >
              {SIZES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
              <option value="custom">{tr('Własny…')}</option>
            </select>
            {custom && <CustomSize size={size} onChange={setSize} />}
          </>
        )}
      </div>

      {desktop === 'gnome-wayland' && <p className="text-xs text-muted-foreground">{tr('Nowy GNOME (od wersji 49) sam wybiera rozmiar na start. Rozciągnij okno myszką, a rozdzielczość się dopasuje.')}</p>}
      {effMode === 'wslg' && running?.mode === 'wslg' && <p className="text-xs text-muted-foreground">{tr('Nowy rozmiar zadziała po ponownym uruchomieniu pulpitu.')}</p>}

      {/* Brakujace czesci */}
      {fam && notInstalled.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{st.desktops.length ? tr('Dodaj inny pulpit:') : tr('Zainstaluj pulpit:')}</span>
          <select className={selectCls} value={pickInstall} onChange={(e) => setToInstall(e.target.value as DesktopEnv)}>
            <DesktopOptions ids={notInstalled.map((d) => d.id)} />
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setInstalling(pickInstall)
              setJustInstalled(null)
              startJob(tr('Instalacja {0}', DESKTOPS.find((d) => d.id === pickInstall)?.label), () => gui.installDesktopParts(distro, fam, pickInstall, isWayland(pickInstall) ? 'wayland' : rdpArch ? null : m.tool))
            }}
          >
            <Download />
            {tr('Zainstaluj')}
          </Button>
          <span className="text-xs text-muted-foreground">{tr('ok. 0,5–2 GB, kilka minut')}</span>
        </div>
      )}
      {justInstalled && desktop === justInstalled && (
        <p className="rounded-lg bg-chart-3/30 px-3 py-2 text-sm">{tr('{0} jest zainstalowany i wybrany. Wybierz sposób wyświetlania i kliknij „Uruchom pulpit”.', DESKTOPS.find((d) => d.id === justInstalled)?.label ?? '')}</p>
      )}
      {seamlessBad && <p className="text-xs text-amber-600 dark:text-amber-400">{tr('Tryb bezszwowy potrzebuje panelu XFCE, LXQt albo MATE. Wybierz inny pulpit albo zainstaluj XFCE.')}</p>}
      {rdpArch ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">{tr('Na Archu xrdp jest tylko w AUR. Wybierz Okno albo WSLg.')}</p>
      ) : wslgMissing ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">{tr('WSLg nie działa w tej dystrybucji. Zaktualizuj WSL (niżej).')}</p>
      ) : (
        !toolOk &&
        fam && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">{tr('Brakuje:')}{' '}{TOOL_LABEL[tool]}.</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => startJob(tr('Instalacja: {0}', TOOL_LABEL[tool]), () => gui.installDesktopParts(distro, fam, null, tool))}>
              <Download />
              {tr('Doinstaluj')}
            </Button>
          </div>
        )
      )}

      {log !== null && (
        <div className="grid gap-2">
          <pre className="max-h-48 overflow-auto rounded-lg border bg-background p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">{log || tr('Dziennik jest pusty.')}</pre>
          {log && (
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => navigator.clipboard.writeText(log).then(() => toast.push('success', tr('Skopiowano')))}>
              <Copy />
              {tr('Kopiuj dziennik')}
            </Button>
          )}
        </div>
      )}

      {/* Start / stop */}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
        {running && (
          <span className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-emerald-500" />
            {tr('Działa:')}{' '}{DESKTOPS.find((d) => d.id === running.desktop)?.label}, {MODES.find((x) => x.id === running.mode)?.label}
            {running.port > 0 && running.mode !== 'rdp' && tr(' (VNC localhost:{0})', running.port)}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            if (log !== null) return setLog(null)
            const r = await gui.desktopLog(distro)
            setLog(r.ok ? r.text : r.error)
          }}
        >
          <ScrollText />
          {log === null ? tr('Dziennik pulpitu') : tr('Ukryj dziennik')}
        </Button>
        {running && (
          <Button size="sm" variant="ghost" onClick={() => toast.run(tr('Zatrzymywanie pulpitu…'), tr('Pulpit zatrzymany'), () => gui.stopSession(distro)).then(load)}>
            <MonitorOff />
            {tr('Zatrzymaj')}
          </Button>
        )}
        <Button size="sm" disabled={busy || starting || !desktop || !toolOk || rdpArch || wslgMissing || seamlessBad} onClick={start}>
          {starting ? <LoaderCircle className="animate-spin" /> : running && (effMode === 'window' || effMode === 'fullscreen') && (running.mode === 'window' || running.mode === 'fullscreen') ? <Monitor /> : <Play />}
          {running && (running.mode === 'window' || running.mode === 'fullscreen') && (effMode === 'window' || effMode === 'fullscreen') ? tr('Otwórz okno') : tr('Uruchom pulpit')}
        </Button>
      </div>
    </div>
  )
}

/** Czytelna nazwa pulpitu i trybu, np. „KDE Plasma · Okno”. */
export function desktopLabel(distro: string): { desktop: string; mode: string } | null {
  const p = lastDesktop(distro)
  if (!p) return null
  return { desktop: DESKTOPS.find((d) => d.id === p.desktop)?.label ?? p.label ?? p.desktop.replace(/^session:[wx]:|\.desktop$/g, ''), mode: MODES.find((m) => m.id === p.mode)?.label ?? p.mode }
}
