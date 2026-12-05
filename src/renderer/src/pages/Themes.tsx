import { useState } from 'react'
import { Check, ClipboardPaste, ExternalLink, Link2, Monitor, Moon, Sun, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Segmented } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { useTheme } from '@/lib/theme-context'
import { parseThemeText, themeUrlToJson, type Mode, type Theme } from '@/lib/themes'
import { cn } from '@/lib/utils'
import { tr } from '@/lib/i18n'

function ThemeTile({ theme, dark, active, onSelect, onRemove }: { theme: Theme; dark: boolean; active: boolean; onSelect(): void; onRemove?: () => void }) {
  const v = { ...theme.light, ...(dark ? theme.dark : {}) }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => e.key === 'Enter' && onSelect()}
      className={cn('group relative cursor-pointer rounded-xl border p-1.5 transition-colors hover:border-primary/40', active && 'border-primary ring-1 ring-primary')}
    >
      {/* Miniatura rysowana kolorami samego motywu */}
      <div className="flex h-20 overflow-hidden rounded-lg border" style={{ background: v.background, borderColor: v.border }}>
        <div className="w-1/4" style={{ background: v.sidebar ?? v.card ?? v.background, borderRight: `1px solid ${v.border}` }} />
        <div className="flex flex-1 flex-col gap-1.5 p-2">
          <div className="h-1.5 w-1/2 rounded-full" style={{ background: v.foreground, opacity: 0.8 }} />
          <div className="h-1.5 w-3/4 rounded-full" style={{ background: v['muted-foreground'] ?? v.foreground, opacity: 0.5 }} />
          <div className="mt-auto flex gap-1">
            <div className="h-3 w-8 rounded" style={{ background: v.primary }} />
            <div className="h-3 w-6 rounded" style={{ background: v.secondary ?? v.muted }} />
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 px-1 pt-2 pb-0.5">
        <span className="flex-1 truncate text-xs font-medium">{theme.name}</span>
        {theme.source === 'tweakcn' && <Badge className="px-1.5">tweakcn</Badge>}
        {active && <Check className="size-3.5 text-primary" />}
      </div>
      {onRemove && (
        <button
          title={tr('Usuń motyw')}
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="absolute top-3 right-3 hidden size-6 items-center justify-center rounded-md bg-background/90 text-muted-foreground shadow-sm group-hover:flex hover:text-destructive"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
    </div>
  )
}

function ImportCard() {
  const { addTheme } = useTheme()
  const [tab, setTab] = useState<'link' | 'code'>('link')
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const finish = (parsed: ReturnType<typeof parseThemeText>) => {
    const t = addTheme({ ...parsed, name: name.trim() || parsed.name })
    setMessage({ ok: true, text: tr('Dodano i włączono motyw „{0}”.', t.name) })
    setUrl('')
    setCode('')
    setName('')
  }

  const importLink = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const jsonUrl = themeUrlToJson(url)
      const res = await window.omnitux.fetchText(jsonUrl)
      if (!res.ok) throw new Error(tr('Nie udało się pobrać motywu: {0}', res.error))
      finish(parseThemeText(res.text))
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const importCode = () => {
    setMessage(null)
    try {
      finish(parseThemeText(code))
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Card>
      <CardHeader
        title={tr('Importuj z tweakcn')}
        description={tr('Stwórz motyw na tweakcn.com i dodaj go linkiem albo wklejonym kodem CSS.')}
        action={
          <Button variant="outline" size="sm" onClick={() => window.omnitux.openExternal('https://tweakcn.com/editor/theme')}>
            <ExternalLink />
            {tr('Otwórz tweakcn')}
          </Button>
        }
      />
      <CardBody className="grid gap-3">
        <Segmented<"link" | "code">
          value={tab}
          onChange={setTab}
          options={[
            { value: 'link', label: tr('Link'), icon: <Link2 /> },
            { value: 'code', label: tr('Kod CSS'), icon: <ClipboardPaste /> }
          ]}
        />
        {tab === 'link' ? (
          <div className="flex gap-2">
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://tweakcn.com/themes/…" />
            <Button disabled={!url.trim() || busy} onClick={importLink}>
              {busy ? tr('Pobieranie…') : tr('Importuj')}
            </Button>
          </div>
        ) : (
          <>
            <Textarea value={code} onChange={(e) => setCode(e.target.value)} placeholder={':root {\n  --background: oklch(1 0 0);\n  ...\n}\n.dark {\n  ...\n}'} />
            <div className="flex gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Nazwa motywu (opcjonalnie)')} />
              <Button disabled={!code.trim()} onClick={importCode}>
                {tr('Importuj')}
              </Button>
            </div>
          </>
        )}
        {message && <p className={cn('text-xs', message.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>{message.text}</p>}
      </CardBody>
    </Card>
  )
}

export function ThemesPage() {
  const { themes, theme, mode, isDark, setMode, setThemeId, removeTheme } = useTheme()
  return (
    <>
      <PageHeader
        title={tr('Motywy')}
        description={tr('Wygląd aplikacji. Motywy są zgodne z tweakcn.com.')}
        action={
          <Segmented<Mode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'light', label: tr('Jasny'), icon: <Sun /> },
              { value: 'dark', label: tr('Ciemny'), icon: <Moon /> },
              { value: 'system', label: tr('Systemowy'), icon: <Monitor /> }
            ]}
          />
        }
      />
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {themes.map((t) => (
            <ThemeTile
              key={t.id}
              theme={t}
              dark={isDark}
              active={t.id === theme.id}
              onSelect={() => setThemeId(t.id)}
              onRemove={t.source === 'tweakcn' ? () => removeTheme(t.id) : undefined}
            />
          ))}
        </div>
        <ImportCard />
      </div>
    </>
  )
}
