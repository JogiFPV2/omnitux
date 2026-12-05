import { isLang, translate, type Lang } from '../shared/i18n'

/** Jezyk komunikatow z procesu glownego. Ustawia go okno przy starcie (app:lang). */
let lang: Lang = 'en'

export function setLang(l: unknown) {
  if (isLang(l)) lang = l
}

export function tr(key: string, ...args: unknown[]): string {
  return translate(lang, key, args)
}
