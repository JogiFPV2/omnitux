import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { net, type WebContents } from 'electron'
import type { DistroCatalogEntry, DistroResolved } from '../shared/types'
import { nextJobId } from './gui'
import { taskSender } from './tasks'
import { log } from './log'
import { tr } from './i18n'

/**
 * Pobieranie popularnych dystrybucji (obrazy live, ktore umie instalator WSL).
 * Wersji nie wpisujemy na sztywno: przy kazdym pobraniu czytamy oficjalny plik sum kontrolnych
 * (albo API), wybieramy najnowszy obraz i sprawdzamy SHA-256 calego pliku po pobraniu.
 */

interface Source {
  entry: DistroCatalogEntry
  resolve(variant: string): Promise<DistroResolved>
}

const TIMEOUT = 20000

async function getText(url: string): Promise<string> {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), TIMEOUT)
  try {
    const res = await net.fetch(url, { signal: ctl.signal })
    if (!res.ok) throw new Error(`${url}: kod ${res.status}`)
    return await res.text()
  } finally {
    clearTimeout(t)
  }
}

/** Porownanie wersji w nazwach plikow ("24.04.3" > "24.04.10" nie, tylko numerycznie). */
export function versionKey(name: string) {
  // Oznaczenia architektury (amd64, x86_64, 64bit) to nie wersja.
  const clean = name.replace(/x86_64|amd64|aarch64|arm64|i[3-6]86|riscv64|64-?bit/gi, '')
  return (clean.match(/\d+/g) ?? []).map(Number)
}
export function newest(names: string[]) {
  return [...names].sort((a, b) => {
    const x = versionKey(a)
    const y = versionKey(b)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
    return 0
  })[0]
}

/** Wiersze pliku sum: "hash  plik", "hash *plik" albo BSD "SHA256 (plik) = hash". Zwraca [plik, hash]. */
export function parseSums(text: string): [string, string][] {
  const rows: [string, string][] = []
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    let m = l.match(/^([0-9a-f]{64})\s+\*?(\S+)$/i)
    if (m) rows.push([m[2].replace(/^\.\//, ''), m[1].toLowerCase()])
    else if ((m = l.match(/^SHA256\s*\((\S+)\)\s*=\s*([0-9a-f]{64})$/i))) rows.push([m[1].replace(/^\.\//, ''), m[2].toLowerCase()])
  }
  return rows
}

/** Czyta plik sum i wybiera najnowszy obraz pasujacy do wzorca. */
async function fromSums(base: string, sumsFile: string, re: RegExp): Promise<DistroResolved> {
  const rows = parseSums(await getText(base + sumsFile)).filter(([f]) => re.test(f))
  if (!rows.length) throw new Error(tr('Nie znalazłem obrazu na serwerze. Spróbuj później.'))
  const file = newest(rows.map((r) => r[0]))
  const sha256 = rows.find((r) => r[0] === file)![1]
  return { file, url: base + file, sha256, sumsUrl: base + sumsFile }
}

/** Nazwy plikow z listy katalogu serwera (href="..."), pasujace do wzorca. */
async function listFiles(index: string, re: RegExp): Promise<string[]> {
  const html = await getText(index)
  return [...new Set([...html.matchAll(/href="([^"?#/]+)"/g)].map((m) => decodeURIComponent(m[1])).filter((n) => re.test(n)))]
}

/** Fedora: najnowsze wydanie, potem plik *-CHECKSUM w folderze edycji. */
async function fedora(edition: string, isoRe: RegExp): Promise<DistroResolved> {
  const base = 'https://download.fedoraproject.org/pub/fedora/linux/releases/'
  const html = await getText(base)
  const vers = [...html.matchAll(/href="(\d+)\/"/g)].map((m) => m[1])
  if (!vers.length) throw new Error(tr('Nie znalazłem wersji na serwerze.'))
  const dir = `${base}${newest(vers)}/${edition}/x86_64/iso/`
  const sums = (await listFiles(dir, /CHECKSUM$/))[0]
  if (!sums) throw new Error(tr('Nie znalazłem pliku sum kontrolnych na serwerze.'))
  return fromSums(dir, sums, isoRe)
}

/** openSUSE Tumbleweed: plik .sha256 obok obrazu "Current" podaje nazwe aktualnego snapshotu. */
async function opensuse(flavor: string): Promise<DistroResolved> {
  const base = 'https://download.opensuse.org/tumbleweed/iso/'
  const sumsFile = `openSUSE-Tumbleweed-${flavor}-Live-x86_64-Current.iso.sha256`
  const rows = parseSums(await getText(base + sumsFile))
  if (!rows.length) throw new Error(tr('Nie znalazłem obrazu na serwerze. Spróbuj później.'))
  const [file, sha256] = rows[0]
  const name = file.split('/').pop()!
  return { file: name, url: base + name, sha256, sumsUrl: base + sumsFile }
}

/** Gentoo: latest-iso.txt wskazuje sciezke obrazu, obok lezy plik .sha256. */
async function gentoo(): Promise<DistroResolved> {
  const base = 'https://distfiles.gentoo.org/releases/amd64/autobuilds/'
  const list = await getText(base + 'latest-iso.txt')
  const path = list
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0])
    .find((p) => /^[\w./-]*livegui-amd64-[\w.]+\.iso$/.test(p ?? ''))
  if (!path || path.includes('..')) throw new Error(tr('Nie znalazłem obrazu na serwerze. Spróbuj później.'))
  const file = path.split('/').pop()!
  const rows = parseSums(await getText(base + path + '.sha256')).filter(([f]) => f.endsWith(file))
  if (!rows.length) throw new Error(tr('Nie znalazłem pliku sum kontrolnych na serwerze.'))
  return { file, url: base + path, sha256: rows[0][1], sumsUrl: base + path + '.sha256' }
}

/** Najnowszy podfolder z numerem wersji na liscie katalogu serwera (np. Linux Mint). */
async function newestDir(index: string): Promise<string> {
  const html = await getText(index)
  const dirs = [...html.matchAll(/href="(\d+(?:\.\d+)*)\/"/g)].map((m) => m[1])
  if (!dirs.length) throw new Error(tr('Nie znalazłem wersji na serwerze.'))
  return newest(dirs)
}

const UBUNTU_LTS = '26.04'
const UBUNTU_OLD_LTS = '24.04'
const LTS_VARIANTS = [
  { id: UBUNTU_LTS, label: `${UBUNTU_LTS} LTS` },
  { id: UBUNTU_OLD_LTS, label: `${UBUNTU_OLD_LTS} LTS` }
]

/** Odmiany Ubuntu z cdimage.ubuntu.com (ta sama budowa folderow i nazw plikow). */
function flavor(id: string, name: string, dir: string, prefix: string, description: string, home: string, variants = LTS_VARIANTS): Source {
  return {
    entry: { id, name, family: 'debian', description, variants, home },
    resolve: (v) => fromSums(`https://cdimage.ubuntu.com/${dir}/releases/${v}/release/`, 'SHA256SUMS', new RegExp(`^${prefix}-[\\d.]+-(?:desktop|dvd)-amd64\\.iso$`))
  }
}

const SOURCES: Source[] = [
  {
    entry: { id: 'ubuntu', name: 'Ubuntu', family: 'debian', description: 'Najpopularniejszy Linux, wydanie LTS z GNOME.', variants: LTS_VARIANTS, home: 'https://ubuntu.com' },
    resolve: (v) => fromSums(`https://releases.ubuntu.com/${v}/`, 'SHA256SUMS', /^ubuntu-[\d.]+-desktop-amd64\.iso$/)
  },
  flavor('kubuntu', 'Kubuntu', 'kubuntu', 'kubuntu', 'Ubuntu z pulpitem KDE Plasma.', 'https://kubuntu.org'),
  flavor('xubuntu', 'Xubuntu', 'xubuntu', 'xubuntu', 'Ubuntu z lekkim pulpitem XFCE.', 'https://xubuntu.org'),
  flavor('lubuntu', 'Lubuntu', 'lubuntu', 'lubuntu', 'Najlżejsze Ubuntu, pulpit LXQt.', 'https://lubuntu.me'),
  flavor('ubuntu-mate', 'Ubuntu MATE', 'ubuntu-mate', 'ubuntu-mate', 'Ubuntu z klasycznym pulpitem MATE.', 'https://ubuntu-mate.org', [LTS_VARIANTS[1]]),
  flavor('ubuntu-budgie', 'Ubuntu Budgie', 'ubuntu-budgie', 'ubuntu-budgie', 'Ubuntu z eleganckim pulpitem Budgie.', 'https://ubuntubudgie.org'),
  flavor('ubuntu-cinnamon', 'Ubuntu Cinnamon', 'ubuntucinnamon', 'ubuntucinnamon', 'Ubuntu z pulpitem Cinnamon, podobnym do Windows.', 'https://ubuntucinnamon.org'),
  flavor('ubuntu-unity', 'Ubuntu Unity', 'ubuntu-unity', 'ubuntu-unity', 'Ubuntu z pulpitem Unity.', 'https://ubuntuunity.org'),
  flavor('edubuntu', 'Edubuntu', 'edubuntu', 'edubuntu', 'Ubuntu z programami do nauki.', 'https://edubuntu.org'),
  flavor('ubuntustudio', 'Ubuntu Studio', 'ubuntustudio', 'ubuntustudio', 'Ubuntu do pracy z dźwiękiem, grafiką i wideo.', 'https://ubuntustudio.org'),
  flavor('ubuntukylin', 'Ubuntu Kylin', 'ubuntukylin', 'ubuntukylin', 'Ubuntu z pulpitem UKUI.', 'https://www.ubuntukylin.com'),
  {
    entry: {
      id: 'mint',
      name: 'Linux Mint',
      family: 'debian',
      description: 'Przyjazny dla osób z Windows, oparty na Ubuntu.',
      variants: [
        { id: 'cinnamon', label: 'Cinnamon' },
        { id: 'xfce', label: 'XFCE' },
        { id: 'mate', label: 'MATE' }
      ],
      home: 'https://linuxmint.com'
    },
    resolve: async (v) => {
      const base = 'https://mirrors.edge.kernel.org/linuxmint/stable/'
      const ver = await newestDir(base)
      return fromSums(`${base}${ver}/`, 'sha256sum.txt', new RegExp(`^linuxmint-[\\d.]+-${v}-64bit\\.iso$`))
    }
  },
  {
    entry: {
      id: 'debian',
      name: 'Debian',
      family: 'debian',
      description: 'Stabilny i sprawdzony, wersja live.',
      variants: [
        { id: 'kde', label: 'KDE Plasma' },
        { id: 'xfce', label: 'XFCE' },
        { id: 'gnome', label: 'GNOME' }
      ],
      home: 'https://www.debian.org'
    },
    resolve: (v) => fromSums('https://cdimage.debian.org/debian-cd/current-live/amd64/iso-hybrid/', 'SHA256SUMS', new RegExp(`^debian-live-[\\d.]+-amd64-${v}\\.iso$`))
  },
  {
    entry: { id: 'kali', name: 'Kali Linux', family: 'debian', description: 'Narzędzia do testów bezpieczeństwa, wersja live.', variants: [{ id: 'live', label: 'Live' }], home: 'https://www.kali.org' },
    resolve: () => fromSums('https://cdimage.kali.org/current/', 'SHA256SUMS', /^kali-linux-[\d.]+[a-z]?-live-amd64\.iso$/)
  },
  {
    entry: {
      id: 'popos',
      name: 'Pop!_OS',
      family: 'debian',
      description: 'Od System76, z pulpitem COSMIC.',
      variants: [
        { id: 'intel', label: 'Intel / AMD' },
        { id: 'nvidia', label: 'NVIDIA' }
      ],
      home: 'https://system76.com/pop'
    },
    resolve: async (v) => {
      const j = JSON.parse(await getText(`https://api.pop-os.org/builds/24.04/${v === 'nvidia' ? 'nvidia' : 'intel'}`)) as { url?: string; sha_sum?: string }
      if (!j.url || !/^https:\/\//.test(j.url) || !j.sha_sum || !/^[0-9a-f]{64}$/i.test(j.sha_sum)) throw new Error(tr('Serwer Pop!_OS zwrócił nieoczekiwane dane.'))
      return { file: j.url.split('/').pop()!, url: j.url, sha256: j.sha_sum.toLowerCase(), sumsUrl: `https://api.pop-os.org/builds/24.04/${v}` }
    }
  },
  {
    entry: {
      id: 'fedora',
      name: 'Fedora',
      family: 'fedora',
      description: 'Nowoczesny system od Red Hat, zawsze świeże wersje programów.',
      variants: [
        { id: 'workstation', label: 'Workstation (GNOME)' },
        { id: 'kde', label: 'KDE Plasma' }
      ],
      home: 'https://fedoraproject.org'
    },
    resolve: (v) =>
      v === 'kde'
        ? fedora('KDE', /^Fedora-KDE(?:-Desktop)?-Live-[\w.-]+\.iso$/)
        : fedora('Workstation', /^Fedora-Workstation-Live-[\w.-]+\.iso$/)
  },
  {
    entry: {
      id: 'opensuse',
      name: 'openSUSE Tumbleweed',
      family: 'suse',
      description: 'Ciągle aktualizowany system z SUSE, testowany automatycznie.',
      variants: [
        { id: 'KDE', label: 'KDE Plasma' },
        { id: 'GNOME', label: 'GNOME' },
        { id: 'XFCE', label: 'XFCE' }
      ],
      home: 'https://get.opensuse.org/tumbleweed'
    },
    resolve: (v) => opensuse(v)
  },
  {
    entry: {
      id: 'void',
      name: 'Void Linux',
      family: 'void',
      description: 'Niezależny, szybki, z runit zamiast systemd.',
      variants: [
        { id: 'xfce', label: 'XFCE' },
        { id: 'base', label: 'Podstawowy (bez pulpitu)' }
      ],
      home: 'https://voidlinux.org'
    },
    resolve: (v) =>
      fromSums('https://repo-default.voidlinux.org/live/current/', 'sha256sum.txt', v === 'xfce' ? /^void-live-x86_64-\d+-xfce\.iso$/ : /^void-live-x86_64-\d+-base\.iso$/)
  },
  {
    entry: { id: 'gentoo', name: 'Gentoo', family: 'gentoo', description: 'Dla zaawansowanych, programy kompilowane pod Twój komputer. Wersja live z KDE.', variants: [{ id: 'livegui', label: 'LiveGUI (KDE)' }], home: 'https://www.gentoo.org' },
    resolve: () => gentoo()
  },
  {
    entry: { id: 'arch', name: 'Arch Linux', family: 'arch', description: 'Minimalny, zawsze najnowsze pakiety.', variants: [{ id: 'latest', label: 'Najnowszy' }], home: 'https://archlinux.org' },
    resolve: () => fromSums('https://geo.mirror.pkgbuild.com/iso/latest/', 'sha256sums.txt', /^archlinux-\d{4}\.\d{2}\.\d{2}-x86_64\.iso$/)
  }
]

export function catalog(): DistroCatalogEntry[] {
  return SOURCES.map(({ entry: e }) => ({ ...e, description: tr(e.description), variants: e.variants.map((v) => ({ ...v, label: tr(v.label) })) }))
}

function source(id: string, variant: string) {
  const s = SOURCES.find((x) => x.entry.id === id)
  if (!s || !s.entry.variants.some((v) => v.id === variant)) throw new Error(tr('Nieznana dystrybucja.'))
  return s
}

export async function resolveDistro(id: string, variant: string) {
  const r = await source(id, variant).resolve(variant)
  if (!/^[A-Za-z0-9._+-]+\.iso$/.test(r.file)) throw new Error(tr('Nieprawidłowa nazwa pliku z serwera.'))
  return r
}

async function sha256File(path: string, onProgress?: (n: number) => void) {
  const h = createHash('sha256')
  let n = 0
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) {
    h.update(chunk as Buffer)
    n += (chunk as Buffer).length
    onProgress?.(n)
  }
  return h.digest('hex')
}

const active = new Map<number, AbortController>()

export function cancelDownload(id: number) {
  active.get(id)?.abort()
}

/**
 * Pobiera obraz do folderu (plik tymczasowy .part, potem zmiana nazwy). SHA-256 liczony w trakcie.
 * Zdarzenia: job:output, job:progress (bajty, razem), job:done { ok, path }.
 */
export function downloadDistro(sender: WebContents, id: string, variant: string, folder: string): number {
  const src = source(id, variant)
  if (!folder || !existsSync(folder)) throw new Error(tr('Wybierz istniejący folder.'))
  const job = nextJobId()
  const ctl = new AbortController()
  const send = taskSender(sender, job, { kind: 'download', title: tr('Pobieranie {0}', src.entry.name), cancel: () => ctl.abort() })
  const out = (s: string) => send('job:output', s)
  active.set(job, ctl)

  ;(async () => {
    let part = ''
    try {
      out(tr('Sprawdzam najnowszą wersję na oficjalnym serwerze…\n'))
      const r = await resolveDistro(id, variant)
      const target = join(folder, r.file)
      part = target + '.part'
      out(tr('Plik: {0}\nŹródło: {1}\nSuma SHA-256 (z {2}): {3}\n', r.file, r.url, r.sumsUrl, r.sha256))

      // Plik juz jest? Sprawdzamy sume i nie pobieramy drugi raz.
      if (existsSync(target)) {
        out(tr('Plik już istnieje, sprawdzam sumę…\n'))
        const size = (await stat(target)).size
        if ((await sha256File(target, (n) => send('job:progress', n, size))) === r.sha256) {
          out(tr('Suma się zgadza, pobieranie niepotrzebne.\n'))
          send('job:done', { ok: true, path: target })
          return
        }
        out(tr('Suma się nie zgadza, pobieram od nowa.\n'))
      }

      const res = await net.fetch(r.url, { signal: ctl.signal })
      if (!res.ok || !res.body) throw new Error(tr('Serwer zwrócił kod {0}.', res.status))
      const total = Number(res.headers.get('content-length')) || 0
      const hash = createHash('sha256')
      const file = createWriteStream(part)
      let done = 0
      let last = 0
      const reader = res.body.getReader()
      for (;;) {
        const { value, done: end } = await reader.read()
        if (end) break
        hash.update(value)
        done += value.length
        if (!file.write(value)) await new Promise((ok) => file.once('drain', ok))
        if (Date.now() - last > 250) {
          last = Date.now()
          send('job:progress', done, total)
        }
      }
      await new Promise<void>((ok, bad) => file.end((err?: Error | null) => (err ? bad(err) : ok())))
      send('job:progress', done, total || done)
      const got = hash.digest('hex')
      if (got !== r.sha256) throw new Error(tr('Suma SHA-256 się nie zgadza (plik uszkodzony albo podmieniony). Oczekiwano {0}, jest {1}.', r.sha256, got))
      await rm(target, { force: true })
      await rename(part, target)
      out(tr('Gotowe, suma SHA-256 się zgadza.\n{0}\n', target))
      send('job:done', { ok: true, path: target })
    } catch (e) {
      const msg = ctl.signal.aborted ? tr('Pobieranie przerwane.') : e instanceof Error ? e.message : String(e)
      log('distro download', id, variant, msg)
      if (part) await rm(part, { force: true }).catch(() => {})
      out(`!!! ${msg}\n`)
      send('job:done', { ok: false, error: msg })
    } finally {
      active.delete(job)
    }
  })()
  return job
}
