import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Dialog({ open, onClose, title, description, children, footer, className }: { open: boolean; onClose(): void; title: string; description?: string; children?: ReactNode; footer?: ReactNode; className?: string }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  // Portal: okno nie moze siedziec w elemencie z backdrop-blur (np. stopka postepu), bo wtedy „fixed” liczy sie od niego.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div className={cn('w-full max-w-md rounded-2xl border bg-popover text-popover-foreground shadow-2xl', className)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 px-5 pt-5">
          <div className="flex-1">
            <h2 className="font-semibold">{title}</h2>
            {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
        {children && <div className="px-5 pt-4">{children}</div>}
        {footer && <div className="flex justify-end gap-2 px-5 pt-5 pb-5">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}
