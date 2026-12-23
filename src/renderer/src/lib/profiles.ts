import type { DesktopEnv } from '../../../shared/types'
import { tr } from '@/lib/i18n'

/** Profil instalacji: pakiety, pulpit i przelaczniki jednym wyborem. Konto pochodzi z Ustawien, hasla tu nie ma. */
export interface InstallProfile {
  id: string
  name: string
  packages: string[]
  desktop: DesktopEnv | null
  systemd: boolean
  builtin?: boolean
}

export const BUILTIN_PROFILES: InstallProfile[] = [
  { id: 'dev', name: tr('Programista'), packages: ['git', 'curl', 'build', 'python', 'node', 'ripgrep', 'fzf', 'gh', 'neovim'], desktop: null, systemd: true, builtin: true },
  { id: 'ai', name: tr('Narzędzia AI'), packages: ['git', 'curl', 'node', 'python', 'uv', 'claude', 'codex', 'gemini'], desktop: null, systemd: true, builtin: true },
  { id: 'desktop', name: tr('Pulpit XFCE'), packages: ['git', 'curl', 'archives', 'mpv'], desktop: 'xfce', systemd: true, builtin: true }
]

const KEY = 'omnitux.profiles.v1'

export function loadProfiles(): InstallProfile[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.packages)) : []
  } catch {
    return []
  }
}

export function saveProfiles(list: InstallProfile[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    /* brak localStorage */
  }
}
