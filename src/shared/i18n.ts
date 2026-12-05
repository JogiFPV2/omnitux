/**
 * Tlumaczenia. Kluczem jest polski tekst zrodlowy, wiec brak tlumaczenia pokazuje tekst po angielsku,
 * a w ostatecznosci po polsku. Parametry: {0}, {1}...
 */
import de from './locales/de'
import en from './locales/en'
import es from './locales/es'
import fr from './locales/fr'
import ja from './locales/ja'
import pt from './locales/pt'
import ru from './locales/ru'
import uk from './locales/uk'
import zh from './locales/zh'

export const LANGUAGES = [
  { code: 'pl', name: 'Polski' },
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'pt', name: 'Português' },
  { code: 'uk', name: 'Українська' },
  { code: 'ru', name: 'Русский' },
  { code: 'zh', name: '中文（简体）' },
  { code: 'ja', name: '日本語' }
] as const

export type Lang = (typeof LANGUAGES)[number]['code']
export type Dict = Record<string, string>

const DICTS: Partial<Record<Lang, Dict>> = { en, de, es, fr, pt, uk, ru, zh, ja }

export function isLang(x: unknown): x is Lang {
  return LANGUAGES.some((l) => l.code === x)
}

/** Jezyk z ustawien systemu ("pl-PL", "pt-BR", "zh-CN"...). Nieznany: angielski. */
export function langFromLocale(locale: string | undefined | null): Lang {
  const base = String(locale ?? '').toLowerCase().split(/[-_]/)[0]
  return isLang(base) ? base : 'en'
}

export function translate(lang: Lang, key: string, args: unknown[]): string {
  const text = lang === 'pl' ? key : (DICTS[lang]?.[key] ?? DICTS.en?.[key] ?? key)
  return args.length ? text.replace(/\{(\d+)\}/g, (m, i) => (Number(i) < args.length ? String(args[Number(i)]) : m)) : text
}
