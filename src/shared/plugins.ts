/**
 * Format pluginu OMNITUX.
 *
 * Plugin to plik .zip z manifest.json w katalogu glownym (opcjonalnie inne pliki, np. skrypty).
 * Plugin nie zawiera kodu JS: opisuje ustawienia, widoki (listy) i akcje (skrypty).
 * Skrypty dostaja dane wylacznie przez zmienne srodowiskowe, wiec nie ma problemow z cudzyslowami:
 *   OMNITUX_DISTRO        nazwa dystrybucji (dla widokow przy dystrybucji)
 *   OMNITUX_SET_<KLUCZ>   wartosc ustawienia pluginu (klucz wielkimi literami)
 *   OMNITUX_ROW_<KOLUMNA> wartosc z zaznaczonego wiersza listy (dla akcji wiersza)
 *   OMNITUX_INPUT         tekst wpisany przez uzytkownika (gdy akcja ma "input")
 *   OMNITUX_PLUGIN_DIR    folder pluginu (sciezka Windows; w WSL dostepna jako /mnt/...)
 */

export type PluginRuntime = 'wsl' | 'wsl-root' | 'powershell'
export type PluginPermission = 'wsl' | 'wsl-root' | 'windows' | 'network'

export interface PluginSetting {
  key: string
  label: string
  type: 'text' | 'number' | 'boolean' | 'select' | 'password' | 'textarea'
  default?: string | number | boolean
  options?: { value: string; label: string }[]
  hint?: string
}

export interface PluginScript {
  runtime: PluginRuntime
  /** Tresc skryptu (bash dla wsl, PowerShell dla powershell)… */
  script?: string
  /** …albo plik w folderze pluginu. */
  file?: string
}

export interface PluginAction extends PluginScript {
  id: string
  label: string
  icon?: string
  /** Pytanie potwierdzajace przed uruchomieniem. */
  confirm?: string
  /** Pole tekstowe przed uruchomieniem; wartosc trafia do OMNITUX_INPUT. */
  input?: { label: string; placeholder?: string; default?: string }
  danger?: boolean
  /** Uruchom w terminalu zamiast w dzienniku aplikacji (dla programow interaktywnych). */
  terminal?: boolean
}

export interface PluginColumn {
  key: string
  label: string
  /** "badge" pokazuje wartosc jako etykiete, "mono" czcionka o stalej szerokosci. */
  style?: 'text' | 'badge' | 'mono'
}

export interface PluginView {
  id: string
  title: string
  description?: string
  /** "distro" = widok dla wybranej dystrybucji, "global" = osobna pozycja w menu bocznym. */
  scope: 'distro' | 'global'
  /** Skrypt wypisujacy wiersze jako JSON (tablica albo jeden obiekt na linie). */
  list?: PluginScript & { columns: PluginColumn[]; empty?: string }
  /** Widok globalny: pokaz wybor dystrybucji (trafia do OMNITUX_DISTRO) takze dla skryptow PowerShell. */
  distroPicker?: boolean
  /** Krotki tekst do paska pluginow (jedna linia), np. "RAM 3,1/15 GB". */
  summary?: PluginScript
  /** Odswiezanie listy co N sekund. */
  refreshSeconds?: number
  actions?: PluginAction[]
  rowActions?: PluginAction[]
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  author?: string
  icon?: string
  permissions: PluginPermission[]
  settings?: PluginSetting[]
  views: PluginView[]
  /**
   * Tlumaczenia tekstow manifestu: { "en": { "tekst oryginalny": "translation" }, "de": {...} }.
   * Brak jezyka: angielski, potem tekst oryginalny.
   */
  locales?: Record<string, Record<string, string>>
}

export type SettingValues = Record<string, string | number | boolean>

export interface InstalledPlugin {
  manifest: PluginManifest
  source: 'builtin' | 'user'
  enabled: boolean
  values: SettingValues
  dir: string
}

export interface PluginsApi {
  list(): Promise<InstalledPlugin[]>
  pickZip(): Promise<string | null>
  inspectZip(path: string): Promise<{ ok: true; token: string; manifest: PluginManifest; files: string[] } | { ok: false; error: string }>
  install(token: string): Promise<{ ok: true } | { ok: false; error: string }>
  uninstall(id: string): Promise<{ ok: true } | { ok: false; error: string }>
  setEnabled(id: string, enabled: boolean): Promise<void>
  saveSettings(id: string, values: SettingValues): Promise<void>
  resetSettings(id: string): Promise<void>
  runList(id: string, viewId: string, distro: string | null): Promise<{ ok: true; rows: Record<string, unknown>[] } | { ok: false; error: string }>
  runAction(id: string, viewId: string, actionId: string, distro: string | null, row: Record<string, unknown> | null, input: string | null): Promise<number>
  exportZip(id: string): Promise<boolean>
  runSummary(id: string, viewId: string, distro: string | null): Promise<{ ok: true; text: string } | { ok: false; error: string }>
}
