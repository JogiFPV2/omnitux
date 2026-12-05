import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react'
import { tr } from '@/lib/i18n'

type Tone = 'success' | 'error' | 'busy'
interface Toast {
  id: number
  tone: Tone
  text: string
}

const Ctx = createContext<{ push(tone: Tone, text: string, ms?: number): number; dismiss(id: number): void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const push = useCallback(
    (tone: Tone, text: string, ms = 5000) => {
      const id = Date.now() + Math.random()
      setToasts((t) => [...t, { id, tone, text }])
      if (tone !== 'busy') setTimeout(() => dismiss(id), ms)
      return id
    },
    [dismiss]
  )
  return (
    <Ctx.Provider value={{ push, dismiss }}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-lg" onClick={() => t.tone !== 'busy' && dismiss(t.id)}>
            {t.tone === 'busy' && <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-primary" />}
            {t.tone === 'success' && <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />}
            {t.tone === 'error' && <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />}
            <span className="min-w-0 flex-1 break-words">{t.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export function useToast() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useToast poza ToastProvider')
  /** Uruchamia operacje z komunikatem "w toku", a potem sukces albo blad. */
  const run = async <T extends { ok: boolean; error?: string } | null>(busyText: string, doneText: string, op: () => Promise<T>): Promise<T> => {
    const id = ctx.push('busy', busyText)
    try {
      const res = await op()
      ctx.dismiss(id)
      if (res === null) return res
      if (res.ok) ctx.push('success', doneText)
      else ctx.push('error', res.error ?? tr('Nieznany błąd'), 9000)
      return res
    } catch (err) {
      ctx.dismiss(id)
      ctx.push('error', err instanceof Error ? err.message : String(err), 9000)
      throw err
    }
  }
  return { ...ctx, run }
}
