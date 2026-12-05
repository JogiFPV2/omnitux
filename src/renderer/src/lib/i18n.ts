import { isLang, langFromLocale, translate, type Lang } from '../../../shared/i18n'

/** Jezyk interfejsu. "auto" = jezyk systemu. Zmiana przeladowuje okno (teksty w stalych modulow). */
const KEY = 'omnitux.lang'

export function languageSetting(): Lang | 'auto' {
  try {
    const v = localStorage.getItem(KEY)
    return isLang(v) ? v : 'auto'
  } catch {
    return 'auto'
  }
}

const setting = languageSetting()
export const lang: Lang = setting === 'auto' ? langFromLocale(navigator.languages?.[0] ?? navigator.language) : setting
document.documentElement.lang = lang

export function tr(key: string, ...args: unknown[]): string {
  return translate(lang, key, args)
}

export function setLanguage(l: Lang | 'auto') {
  try {
    if (l === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, l)
  } catch {
    /* brak localStorage */
  }
  location.reload()
}
