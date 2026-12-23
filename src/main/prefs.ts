import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppPrefs } from '../shared/types'
import { log } from './log'
import { tr } from './i18n'

/**
 * Ustawienia domyslne instalacji. Haslo jest szyfrowane przez Windows (DPAPI, konto uzytkownika)
 * i nigdy nie wraca do okna: okno wie tylko, czy jest zapisane.
 */
interface Stored {
  distroFolder: string
  user: string
  /** Haslo zaszyfrowane przez safeStorage, base64. */
  password?: string
  notify: boolean
  updateCheck: boolean
  updateTest: boolean
}

const DEFAULTS: Stored = { distroFolder: '', user: '', notify: true, updateCheck: true, updateTest: false }
const file = () => join(app.getPath('userData'), 'prefs.json')
let cache: Stored | null = null

function load(): Stored {
  if (cache) return cache
  cache = { ...DEFAULTS }
  try {
    if (existsSync(file())) cache = { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) }
  } catch (e) {
    log('prefs: zly plik', String(e))
  }
  return cache!
}

export function getPrefs(): AppPrefs {
  const { password, ...rest } = load()
  return { ...rest, hasPassword: !!password }
}

export function setPrefs(next: Partial<AppPrefs> & { password?: string | null }): AppPrefs {
  const s = { ...load() }
  if (typeof next.distroFolder === 'string') s.distroFolder = next.distroFolder
  if (typeof next.user === 'string') {
    if (next.user && (!/^[a-z_][a-z0-9_-]{0,31}$/.test(next.user) || next.user === 'root')) throw new Error(tr('Nieprawidłowa nazwa użytkownika.'))
    s.user = next.user
  }
  for (const k of ['notify', 'updateCheck', 'updateTest'] as const) if (typeof next[k] === 'boolean') s[k] = next[k]!
  if (next.password === null) delete s.password
  else if (typeof next.password === 'string' && next.password) {
    if (/[\r\n:]/.test(next.password)) throw new Error(tr('Podaj hasło (bez dwukropka i nowej linii).'))
    // Bez szyfrowania nie zapisujemy hasla wcale.
    if (!safeStorage.isEncryptionAvailable()) throw new Error(tr('Szyfrowanie Windows jest niedostępne, więc hasła nie zapisuję.'))
    s.password = safeStorage.encryptString(next.password).toString('base64')
  }
  writeFileSync(file(), JSON.stringify(s, null, 2))
  cache = s
  return getPrefs()
}

export function savedPassword(): string {
  const p = load().password
  if (!p) return ''
  try {
    return safeStorage.decryptString(Buffer.from(p, 'base64'))
  } catch (e) {
    log('prefs: odszyfrowanie', String(e))
    throw new Error(tr('Nie udało się odczytać zapisanego hasła. Wpisz je ponownie w Ustawieniach.'))
  }
}
