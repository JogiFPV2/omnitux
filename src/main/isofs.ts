import { open, type FileHandle } from 'node:fs/promises'
import { tr } from './i18n'

/**
 * Minimalny czytnik ISO9660 (z nazwami Rock Ridge i Joliet). Czyta tylko katalogi, wiec dziala szybko
 * nawet dla ISO kilku GB. Pliki w ISO leza w ciaglych blokach, wiec warstwe squashfs mozna potem
 * zamontowac w WSL wprost z pliku ISO (loop z przesunieciem), bez kopiowania i bez modulu iso9660.
 */

const SECTOR = 2048

export interface IsoEntry {
  name: string
  isDir: boolean
  /** Przesuniecie w bajtach od poczatku ISO. */
  offset: number
  size: number
}

interface Rec {
  name: string
  extent: number
  size: number
  isDir: boolean
  final: boolean
}

async function read(fh: FileHandle, pos: number, len: number) {
  const buf = Buffer.alloc(len)
  const { bytesRead } = await fh.read(buf, 0, len, pos)
  return buf.subarray(0, bytesRead)
}

function parseRecords(data: Buffer, joliet: boolean): Rec[] {
  const out: Rec[] = []
  let i = 0
  while (i < data.length) {
    const len = data[i]
    if (len === 0) {
      i = (Math.floor(i / SECTOR) + 1) * SECTOR
      continue
    }
    const r = data.subarray(i, i + len)
    i += len
    if (r.length < 34) break
    const extent = r.readUInt32LE(2)
    const size = r.readUInt32LE(10)
    const flags = r[25]
    const nameLen = r[32]
    const raw = r.subarray(33, 33 + nameLen)
    if (nameLen === 1 && (raw[0] === 0 || raw[0] === 1)) continue
    let name: string
    if (joliet) {
      // UCS-2 big-endian
      const sw = Buffer.alloc(raw.length)
      for (let k = 0; k + 1 < raw.length; k += 2) {
        sw[k] = raw[k + 1]
        sw[k + 1] = raw[k]
      }
      name = sw.toString('utf16le')
    } else {
      name = raw.toString('latin1')
      // Rock Ridge: wpis "NM" w obszarze System Use
      let j = 33 + nameLen + ((nameLen + 1) % 2)
      let nm = ''
      while (j + 4 <= r.length) {
        const sig = r.toString('latin1', j, j + 2)
        const l = r[j + 2]
        if (l < 4 || j + l > r.length) break
        if (sig === 'NM') nm += r.toString('utf8', j + 5, j + l)
        j += l
      }
      if (nm) name = nm
    }
    name = name.replace(/;\d+$/, '')
    if (!joliet && !/[a-z]/.test(name)) name = name.replace(/\.$/, '')
    out.push({ name, extent, size, isDir: (flags & 2) !== 0, final: (flags & 0x80) === 0 })
  }
  return out
}

export class IsoReader {
  private constructor(
    private fh: FileHandle,
    private root: { extent: number; size: number },
    private joliet: boolean
  ) {}

  static async open(path: string) {
    const fh = await open(path, 'r')
    try {
      let primary: Buffer | null = null
      let jol: Buffer | null = null
      for (let s = 16; s < 64; s++) {
        const vd = await read(fh, s * SECTOR, SECTOR)
        if (vd.length < SECTOR || vd.toString('latin1', 1, 6) !== 'CD001') break
        if (vd[0] === 255) break
        if (vd[0] === 1 && !primary) primary = vd
        // Joliet: dodatkowy deskryptor z sekwencja ucieczki UCS-2
        if (vd[0] === 2 && vd[88] === 0x25 && vd[89] === 0x2f && [0x40, 0x43, 0x45].includes(vd[90])) jol = vd
      }
      if (!primary) throw new Error(tr('To nie jest obraz ISO9660.'))
      const rootOf = (vd: Buffer) => ({ extent: vd.readUInt32LE(156 + 2), size: vd.readUInt32LE(156 + 10) })
      const reader = new IsoReader(fh, rootOf(primary), false)
      // Bez Rock Ridge nazwy sa obciete do 8.3 i wielkich liter; wtedy lepszy jest Joliet.
      const top = await reader.recs(reader.root)
      const hasRR = top.some((r) => /[a-z]/.test(r.name))
      if (!hasRR && jol) return new IsoReader(fh, rootOf(jol), true)
      return reader
    } catch (e) {
      await fh.close()
      throw e
    }
  }

  close() {
    return this.fh.close()
  }

  private async recs(dir: { extent: number; size: number }) {
    return parseRecords(await read(this.fh, dir.extent * SECTOR, dir.size), this.joliet)
  }

  /** Lista katalogu (sciezka "a/b", wielkosc liter bez znaczenia). Pliki wieloczesciowe sa laczone. */
  async list(path: string): Promise<IsoEntry[] | null> {
    let dir = this.root
    for (const part of path.split('/').filter(Boolean)) {
      const next = (await this.recs(dir)).find((r) => r.isDir && r.name.toLowerCase() === part.toLowerCase())
      if (!next) return null
      dir = next
    }
    const out: IsoEntry[] = []
    let pending: IsoEntry | null = null
    let expect = 0
    for (const r of await this.recs(dir)) {
      if (pending && r.name === pending.name) {
        // Kolejna czesc pliku > 4 GB: musi lezec zaraz za poprzednia.
        if (r.extent * SECTOR !== expect) throw new Error(tr('Plik {0} w ISO nie jest ciągły.', r.name))
        pending.size += r.size
        expect = r.extent * SECTOR + r.size
        if (r.final) pending = null
        continue
      }
      const e: IsoEntry = { name: r.name, isDir: r.isDir, offset: r.extent * SECTOR, size: r.size }
      out.push(e)
      if (!r.final) {
        pending = e
        expect = e.offset + r.size
      } else pending = null
    }
    return out
  }

  async find(path: string): Promise<IsoEntry | null> {
    const parts = path.split('/').filter(Boolean)
    const name = parts.pop()!.toLowerCase()
    return (await this.list(parts.join('/')))?.find((e) => e.name.toLowerCase() === name) ?? null
  }

  async readText(path: string, max = 65536): Promise<string | null> {
    const e = await this.find(path)
    if (!e || e.isDir) return null
    return (await read(this.fh, e.offset, Math.min(e.size, max))).toString('utf8')
  }

  async readAt(offset: number, len: number) {
    return read(this.fh, offset, len)
  }
}

export interface IsoLayer extends IsoEntry {
  /** System plikow warstwy: squashfs albo erofs. */
  fs: 'squashfs' | 'erofs'
}

export interface IsoLayout {
  /**
   * casper: Ubuntu i pochodne, debian-live: Debian/Kali, antix: MX Linux i antiX,
   * arch: Arch i pochodne (archiso), miso: Manjaro i pochodne, liveos: Fedora, openSUSE, Void, Solus
   * (squashfs.img, czesto z obrazem rootfs.img w srodku), gentoo: Gentoo LiveGUI.
   */
  kind: 'casper' | 'debian-live' | 'antix' | 'arch' | 'miso' | 'liveos' | 'gentoo'
  label: string
  /** Warstwy systemu od dolnej do gornej. */
  layers: IsoLayer[]
  /** Kompresja warstw (xz, gzip, zstd… albo erofs). */
  compression: string[]
}

const COMP: Record<number, string> = { 1: 'gzip', 2: 'lzma', 3: 'lzo', 4: 'xz', 5: 'lz4', 6: 'zstd' }

/** Wybiera warstwy Ubuntu 23.04+: najdluzszy lancuch "a.b.c" bez live/instalatora/jezykow, plus jego poprzednicy. */
export function pickCasperLayers(names: string[]): string[] | null {
  const base = names.filter((n) => n.endsWith('.squashfs')).map((n) => n.slice(0, -'.squashfs'.length))
  if (base.includes('filesystem')) return ['filesystem']
  const ok = base.filter((n) => {
    const parts = n.split('.')
    if (parts.some((p) => p === 'live' || p.includes('installer') || p === 'enhanced-secureboot')) return false
    if (parts.slice(1).some((p) => /^[a-z]{2}(-[a-z]{2})?$/i.test(p) && p.length <= 5 && !['no'].includes(p))) return false
    return true
  })
  if (!ok.length) return null
  const best = ok.reduce((a, b) => (b.split('.').length > a.split('.').length ? b : a))
  const parts = best.split('.')
  const chain = parts.map((_, i) => parts.slice(0, i + 1).join('.'))
  return chain.every((c) => base.includes(c)) ? chain : [best]
}

const EROFS_MAGIC = 0xe0f5e1e2

/** Szuka pliku w katalogu bez wzgledu na wielkosc liter. */
function pick(list: IsoEntry[] | null, ...names: string[]): IsoEntry | undefined {
  if (!list) return undefined
  for (const n of names) {
    const e = list.find((x) => !x.isDir && x.name.toLowerCase() === n.toLowerCase())
    if (e) return e
  }
  return undefined
}

export async function readLayout(iso: string): Promise<IsoLayout> {
  const r = await IsoReader.open(iso)
  try {
    const label = (await r.readText('.disk/info', 512))?.trim() ?? ''
    let kind: IsoLayout['kind'] | null = null
    let layers: IsoEntry[] = []
    const top = (await r.list('')) ?? []
    const casper = await r.list('casper')
    const live = await r.list('live')
    const antix = (await r.list('antiX')) ?? (await r.list('mx'))
    // archiso: arch/x86_64/airootfs.sfs, a pochodne czesto zmieniaja nazwe folderu (np. spotato/x86_64).
    let arch = await r.list('arch/x86_64')
    const liveos = await r.list('LiveOS')
    // Manjaro i pochodne (Garuda, BigLinux…): <nazwa>/x86_64/rootfs.sfs (+ desktopfs.sfs).
    let miso: IsoEntry[] | null = null
    for (const d of top.filter((e) => e.isDir && !['boot', 'efi', 'arch', 'casper', 'live', 'liveos', 'isolinux', 'syslinux'].includes(e.name.toLowerCase()))) {
      const l = await r.list(`${d.name}/x86_64`)
      if (!pick(arch, 'airootfs.sfs', 'airootfs.erofs') && pick(l, 'airootfs.sfs', 'airootfs.erofs')) {
        arch = l
        continue
      }
      if (pick(l, 'rootfs.sfs', 'desktopfs.sfs')) {
        miso = l
        break
      }
    }
    if (casper?.some((e) => e.name.endsWith('.squashfs'))) {
      kind = 'casper'
      const chain = pickCasperLayers(casper.map((e) => e.name))
      if (!chain) throw new Error(tr('Nie znalazłem warstwy systemu w folderze casper.'))
      layers = chain.map((c) => casper.find((e) => e.name === `${c}.squashfs`)!)
    } else if (pick(live, 'filesystem.squashfs')) {
      kind = 'debian-live'
      layers = [pick(live, 'filesystem.squashfs')!]
    } else if (pick(antix, 'linuxfs')) {
      kind = 'antix'
      layers = [pick(antix, 'linuxfs')!]
    } else if (pick(arch, 'airootfs.sfs', 'airootfs.erofs')) {
      kind = 'arch'
      layers = [pick(arch, 'airootfs.sfs', 'airootfs.erofs')!]
    } else if (miso) {
      kind = 'miso'
      layers = ['rootfs.sfs', 'desktopfs.sfs'].map((n) => pick(miso, n)).filter((e): e is IsoEntry => !!e)
    } else if (pick(liveos, 'squashfs.img', 'rootfs.img')) {
      kind = 'liveos'
      layers = [pick(liveos, 'squashfs.img', 'rootfs.img')!]
    } else if (pick(top, 'image.squashfs')) {
      kind = 'gentoo'
      layers = [pick(top, 'image.squashfs')!]
    } else if ((await r.list('pool')) && (await r.list('dists'))) {
      throw new Error(tr('To ISO nie zawiera gotowego systemu (np. Debian netinst lub DVD). Użyj obrazu live.'))
    } else {
      throw new Error(tr('Nie rozpoznaję układu tego ISO. Obsługiwane są obrazy live: Ubuntu, Debian, MX Linux, Arch, Manjaro, Fedora, openSUSE, Void i Gentoo oraz ich pochodne.'))
    }
    const compression: string[] = []
    const out: IsoLayer[] = []
    for (const l of layers) {
      const sb = await r.readAt(l.offset, 1100)
      if (sb.toString('latin1', 0, 4) === 'hsqs') {
        compression.push(COMP[sb.readUInt16LE(20)] ?? 'nieznana')
        out.push({ ...l, fs: 'squashfs' })
      } else if (sb.length >= 1028 && sb.readUInt32LE(1024) === EROFS_MAGIC) {
        compression.push('erofs')
        out.push({ ...l, fs: 'erofs' })
      } else throw new Error(tr('{0} nie jest obrazem squashfs ani erofs.', l.name))
    }
    return { kind, label, layers: out, compression }
  } finally {
    await r.close()
  }
}

/** Plik jadra Linuxa w ISO (potrzebny przy instalacji na dysk; w obrazach live jadro lezy obok systemu). */
export async function findKernel(iso: string, kind: IsoLayout['kind']): Promise<IsoEntry | null> {
  const r = await IsoReader.open(iso)
  try {
    const first = (list: IsoEntry[] | null, re: RegExp) => list?.filter((e) => !e.isDir && re.test(e.name)).sort((a, b) => b.name.localeCompare(a.name))[0] ?? null
    if (kind === 'casper') return first(await r.list('casper'), /^vmlinuz(\.efi)?$/i)
    // Debian live; niektore pochodne (np. Soplos) trzymaja jadro w /boot.
    if (kind === 'debian-live') return first(await r.list('live'), /^vmlinuz/i) ?? first(await r.list('boot'), /^vmlinuz/i)
    if (kind === 'antix') return first(await r.list('antiX'), /^vmlinuz$/i)
    if (kind === 'arch') {
      const k = first(await r.list('arch/boot/x86_64'), /^vmlinuz-/i)
      if (k) return k
      for (const d of ((await r.list('')) ?? []).filter((e) => e.isDir)) {
        const k2 = first(await r.list(`${d.name}/boot/x86_64`), /^vmlinuz-/i)
        if (k2) return k2
      }
      return null
    }
    if (kind === 'miso') {
      for (const d of ((await r.list('')) ?? []).filter((e) => e.isDir)) {
        const k = first(await r.list(`${d.name}/boot`), /^vmlinuz-x86_64$/i)
        if (k) return k
      }
      return null
    }
    return first(await r.list('images/pxeboot'), /^vmlinuz$/i) ?? first(await r.list('boot/x86_64/loader'), /^linux$/i) ?? first(await r.list('boot'), /^vmlinuz/i)
  } finally {
    await r.close()
  }
}

/** Nazwy pakietow startowych, ktore warto doinstalowac z katalogu pool w ISO (Ubuntu, Debian live). */
const BOOT_DEB = /^(grub-efi-amd64(-bin|-signed|-unsigned)?|grub2?-common|shim-signed|mokutil|efibootmgr|linux-image-\d[^_]*|linux-modules-\d[^_]*)_[A-Za-z0-9.+~%-]+_(amd64|all)\.deb$/

/** Pakiety .deb z katalogu pool (GRUB EFI, shim, jadro). Pusta lista, gdy ISO nie ma pool. */
export async function findBootPackages(iso: string): Promise<IsoEntry[]> {
  const r = await IsoReader.open(iso)
  const found: IsoEntry[] = []
  try {
    const walk = async (path: string, depth: number) => {
      const list = await r.list(path)
      if (!list) return
      for (const e of list) {
        if (e.isDir && depth < 5) await walk(`${path}/${e.name}`, depth + 1)
        else if (!e.isDir && BOOT_DEB.test(e.name)) found.push(e)
      }
    }
    await walk('pool', 0)
  } finally {
    await r.close()
  }
  return found
}
