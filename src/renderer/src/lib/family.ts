import type { DistroFamily } from '../../../shared/types'
import { tr } from '@/lib/i18n'

/** Nazwa rodziny dystrybucji do etykiet. */
export function familyLabel(f: DistroFamily): string {
  switch (f) {
    case 'debian':
      return tr('Debian/Ubuntu')
    case 'arch':
      return 'Arch'
    case 'fedora':
      return 'Fedora'
    case 'suse':
      return 'openSUSE'
    case 'void':
      return 'Void'
    case 'gentoo':
      return 'Gentoo'
    default:
      return tr('inna rodzina')
  }
}

/** Kolor kafla rodziny z palety motywu. */
export function familyTone(f: DistroFamily): string {
  return { debian: 'var(--chart-2)', arch: 'var(--chart-5)', fedora: 'var(--chart-3)', suse: 'var(--chart-4)', void: 'var(--chart-1)', gentoo: 'var(--chart-2)', other: 'var(--muted)' }[f]
}
