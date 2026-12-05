import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ArrowUp, Download, File, Folder, FolderOpen, FolderPlus, Link2, RefreshCw, Upload } from 'lucide-react'
import type { WslFileEntry } from '../../../shared/types'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/input'
import { Menu } from '@/components/ui/menu'
import { useToast } from '@/components/ui/toast'
import { cn, formatBytes } from '@/lib/utils'
import { tr } from '@/lib/i18n'

function join(dir: string, name: string) {
  return (dir === '/' ? '' : dir) + '/' + name
}

export function FileBrowser({ distro, onBack }: { distro: string; onBack(): void }) {
  const toast = useToast()
  const wsl = window.omnitux.wsl
  const [path, setPath] = useState('/home')
  const [entries, setEntries] = useState<WslFileEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [newDir, setNewDir] = useState<string | null>(null)
  const [pathInput, setPathInput] = useState('/home')

  const load = useCallback(async (p: string) => {
    setEntries(null)
    setError(null)
    setSelected(new Set())
    const res = await wsl.listFiles(distro, p)
    if (res.ok) setEntries(res.entries)
    else setError(res.error)
  }, [distro, wsl])

  useEffect(() => {
    setPathInput(path)
    load(path)
  }, [path, load])

  const crumbs = path.split('/').filter(Boolean)
  const toggle = (name: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(name)) n.delete(name)
      else n.add(name)
      return n
    })

  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <Button variant="ghost" size="icon" title={tr('Wróć do listy')} onClick={onBack}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight">{tr('Pliki ·')}{' '}{distro}</h1>
          <p className="text-sm text-muted-foreground">{tr('Przeglądaj i kopiuj dane między Windows a dystrybucją.')}</p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" title={tr('Folder wyżej')} disabled={path === '/'} onClick={() => setPath('/' + crumbs.slice(0, -1).join('/'))}>
          <ArrowUp />
        </Button>
        <form
          className="min-w-60 flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            setPath(pathInput.startsWith('/') ? pathInput : '/' + pathInput)
          }}
        >
          <Input value={pathInput} onChange={(e) => setPathInput(e.target.value)} className="font-mono text-xs" />
        </form>
        <Button variant="ghost" size="icon" title={tr('Odśwież')} onClick={() => load(path)}>
          <RefreshCw />
        </Button>
        <Menu
          trigger={(t) => (
            <Button variant="outline" onClick={t}>
              <Upload />
              {tr('Wgraj')}
            </Button>
          )}
          items={[
            { label: tr('Pliki z Windows…'), icon: <File />, onClick: () => toast.run(tr('Kopiowanie…'), tr('Skopiowano'), () => wsl.uploadTo(distro, path, 'files')).then(() => load(path)) },
            { label: tr('Folder z Windows…'), icon: <Folder />, onClick: () => toast.run(tr('Kopiowanie…'), tr('Skopiowano'), () => wsl.uploadTo(distro, path, 'folder')).then(() => load(path)) }
          ]}
        />
        <Button
          variant="outline"
          disabled={selected.size === 0}
          onClick={() => toast.run(tr('Kopiowanie do Windows…'), tr('Skopiowano do Windows'), () => wsl.downloadFrom(distro, [...selected].map((n) => join(path, n))))}
        >
          <Download />
          {tr('Pobierz')}{selected.size ? ` (${selected.size})` : ''}
        </Button>
        <Button variant="ghost" size="icon" title={tr('Nowy folder')} onClick={() => setNewDir('')}>
          <FolderPlus />
        </Button>
        <Button variant="ghost" size="icon" title={tr('Otwórz w Eksploratorze')} onClick={() => wsl.openExplorer(distro, path)}>
          <FolderOpen />
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="grid grid-cols-[1fr_100px_150px] gap-3 border-b px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          <span>{tr('Nazwa')}</span>
          <span className="text-right">{tr('Rozmiar')}</span>
          <span>{tr('Zmieniono')}</span>
        </div>
        {error && <p className="p-4 text-sm text-destructive">{error}</p>}
        {!entries && !error && <div className="m-4 h-24 animate-pulse rounded-lg bg-muted" />}
        {entries?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">{tr('Pusty folder')}</p>}
        <div className="max-h-[calc(100vh-300px)] overflow-y-auto">
          {entries?.map((e) => (
            <div
              key={e.name}
              onClick={() => toggle(e.name)}
              onDoubleClick={() => e.isDir && setPath(join(path, e.name))}
              className={cn('grid cursor-default grid-cols-[1fr_100px_150px] items-center gap-3 px-4 py-1.5 text-[13px] hover:bg-accent/50', selected.has(e.name) && 'bg-primary/10 hover:bg-primary/15')}
            >
              <span className="flex min-w-0 items-center gap-2">
                {e.isDir ? <Folder className="size-4 shrink-0 text-primary" /> : e.isLink ? <Link2 className="size-4 shrink-0 text-muted-foreground" /> : <File className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{e.name}</span>
              </span>
              <span className="text-right text-xs text-muted-foreground">{e.isDir ? '—' : formatBytes(e.size)}</span>
              <span className="text-xs text-muted-foreground">{e.mtimeMs ? new Date(e.mtimeMs).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' }) : ''}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{tr('Kliknij, aby zaznaczyć. Kliknij dwa razy folder, aby go otworzyć.')}</p>

      <Dialog
        open={newDir !== null}
        onClose={() => setNewDir(null)}
        title={tr('Nowy folder')}
        footer={
          <Button
            disabled={!newDir || /[/\\]/.test(newDir)}
            onClick={async () => {
              const name = newDir!
              setNewDir(null)
              await toast.run(tr('Tworzenie…'), tr('Utworzono {0}', name), () => wsl.makeDir(distro, join(path, name)))
              load(path)
            }}
          >
            {tr('Utwórz')}
          </Button>
        }
      >
        <Field label={tr('W folderze {0}', path)}>
          <Input value={newDir ?? ''} onChange={(e) => setNewDir(e.target.value)} autoFocus />
        </Field>
      </Dialog>
    </>
  )
}
