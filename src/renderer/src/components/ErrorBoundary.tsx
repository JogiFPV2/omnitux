import { Component, type ErrorInfo, type ReactNode } from 'react'
import { tr } from '@/lib/i18n'

/** Gdy jakis ekran rzuci wyjatek, pokazujemy komunikat zamiast bialego okna. Reszta aplikacji dziala dalej. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: unknown }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI error', error, info.componentStack)
  }

  componentDidUpdate(prev: { resetKey?: unknown }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-5 text-sm">
        <p className="font-medium text-destructive">{tr('Ten ekran napotkał błąd.')}</p>
        <p className="mt-1 font-mono text-xs break-all text-muted-foreground">{this.state.error.message}</p>
        <button className="mt-3 rounded-md border px-3 py-1.5 text-xs hover:bg-accent" onClick={() => this.setState({ error: null })}>
          {tr('Spróbuj ponownie')}
        </button>
      </div>
    )
  }
}
