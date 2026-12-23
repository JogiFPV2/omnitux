import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface MenuItem {
  label: string
  icon?: ReactNode
  onClick(): void
  danger?: boolean
  disabled?: boolean
  /** Dopisek pod nazwa, np. powod blokady. */
  hint?: string
  separatorBefore?: boolean
}

/** Proste menu rozwijane przy przycisku. */
export function Menu({ trigger, items }: { trigger: (toggle: () => void) => ReactNode; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])
  return (
    <div ref={ref} className="relative">
      {trigger(() => setOpen((o) => !o))}
      {open && (
        <div className="absolute right-0 z-40 mt-1 min-w-52 rounded-xl border bg-popover p-1 text-popover-foreground shadow-xl">
          {items.map((it, i) => (
            <div key={i}>
              {it.separatorBefore && <div className="my-1 h-px bg-border" />}
              <button
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false)
                  it.onClick()
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-accent disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:text-muted-foreground',
                  it.danger && 'text-destructive [&_svg]:text-destructive'
                )}
              >
                {it.icon}
                {it.hint ? (
                  <span className="min-w-0">
                    {it.label}
                    <span className="block max-w-60 text-[11px] leading-snug text-muted-foreground">{it.hint}</span>
                  </span>
                ) : (
                  it.label
                )}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
