import { useEffect, useRef } from 'react'

/**
 * Strony z KEEP_ALIVE zostaja zamontowane po zmianie zakladki, wiec ich dane moga sie zestarzec
 * (np. nowa dystrybucja zainstalowana w innej zakladce). App oglasza kazda zmiane strony,
 * a ten hook odswieza dane, gdy strona znow sie pokazuje.
 */
export const announcePage = (id: string) => window.dispatchEvent(new CustomEvent('omnitux:page', { detail: id }))

export function usePageShown(id: string, cb: () => void) {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    let first = true
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) return
      // Pierwsze pokazanie obsluguje juz zwykle ladowanie przy montowaniu.
      if (first) {
        first = false
        return
      }
      ref.current()
    }
    window.addEventListener('omnitux:page', on)
    return () => window.removeEventListener('omnitux:page', on)
  }, [id])
}
