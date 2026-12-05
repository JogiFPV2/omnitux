import { spawn, type ChildProcess } from 'node:child_process'
import { app, type WebContents } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BulkAction, BulkCheck, BulkCheckResult, BulkItem, BulkPlan, BulkState } from '../shared/types'
import { capture } from './packages'
import { nextJobId } from './gui'
import { log } from './log'
import { tr } from './i18n'
import { taskBegin, taskEnd, taskUpdate } from './tasks'

/**
 * Masowa instalacja pakietow i aplikacji w jednej lub kilku dystrybucjach WSL.
 * Sprawdza, co juz jest zainstalowane (i czy jest nowsza wersja), potem instaluje po kolei
 * z postepem calosci, kazdej pozycji, predkoscia pobierania i mozliwoscia anulowania.
 */

const ENV = { ...process.env, WSL_UTF8: '1' }
const NAME_RE = /^[A-Za-z0-9._-]+$/
const TOKEN_RE = /^[A-Za-z0-9.+_-]+(\|[A-Za-z0-9.+_-]+)*\??$/
const NPM_RE = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i
const USER_RE = /^[a-z_][a-z0-9_-]*\$?$/

type Family = 'debian' | 'arch'

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

function checkDistro(d: string) {
  if (!NAME_RE.test(d)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
}

interface Tok {
  alts: string[]
  optional: boolean
}

function tokens(spec: string | undefined): Tok[] {
  if (!spec?.trim()) return []
  return spec
    .trim()
    .split(/\s+/)
    .map((t) => {
      if (!TOKEN_RE.test(t)) throw new Error(tr('Nieprawidłowa nazwa pakietu: {0}', t))
      const optional = t.endsWith('?')
      return { alts: (optional ? t.slice(0, -1) : t).split('|'), optional }
    })
}

function validate(item: BulkItem) {
  tokens(item.debian)
  tokens(item.arch)
  tokens(item.deps)
  if (item.npm && !NPM_RE.test(item.npm)) throw new Error(tr('Nieprawidłowa nazwa pakietu: {0}', item.npm))
  if (item.url && !/^https?:\/\/[^\s'"]+$/i.test(item.url)) throw new Error(tr('Nieprawidłowy link: {0}', item.url))
}

function specFor(item: BulkItem, fam: Family | null): string | undefined {
  return fam === 'debian' ? item.debian : fam === 'arch' ? item.arch : undefined
}

// ---------- Sprawdzanie ----------

const FAMILY_SCRIPT = `if command -v apt-get >/dev/null; then echo F debian; elif command -v pacman >/dev/null; then echo F arch; else echo F other; fi`

function parseAptPolicy(text: string): Map<string, { installed?: string; candidate?: string }> {
  const out = new Map<string, { installed?: string; candidate?: string }>()
  const re = /^(\S+?)(?::[a-z0-9]+)?:\r?\n\s+Installed: (.*)\r?\n\s+Candidate: (.*)$/gm
  for (const m of text.matchAll(re)) {
    const v = (s: string) => (s.trim() === '(none)' ? undefined : s.trim())
    out.set(m[1], { installed: v(m[2]), candidate: v(m[3]) })
  }
  return out
}

function parsePacman(qOut: string, siOut: string): Map<string, { installed?: string; candidate?: string }> {
  const out = new Map<string, { installed?: string; candidate?: string }>()
  for (const line of qOut.split(/\r?\n/)) {
    const [n, v] = line.trim().split(/\s+/)
    if (n && v) out.set(n, { installed: v })
  }
  let name = ''
  for (const line of siOut.split(/\r?\n/)) {
    const m = line.match(/^(Name|Version)\s*:\s*(\S+)/)
    if (!m) continue
    if (m[1] === 'Name') name = m[2]
    else if (name) {
      out.set(name, { ...out.get(name), candidate: m[2] })
      name = ''
    }
  }
  return out
}

/** Stan pozycji opartej na pakietach systemowych. */
function pkgStatus(toks: Tok[], info: Map<string, { installed?: string; candidate?: string }>): BulkCheck {
  let allInstalled = true
  let update: { version?: string; latest?: string } | null = null
  let first: { installed?: string } | undefined
  for (const t of toks) {
    const name = t.alts.find((a) => info.get(a)?.installed) ?? t.alts.find((a) => info.get(a)?.candidate)
    if (!name) {
      if (t.optional) continue
      return { status: 'unavailable', note: tr('Pakietu {0} nie ma w repozytoriach', t.alts.join(' / ')) }
    }
    const i = info.get(name)!
    if (t.optional) continue
    first ??= i
    if (!i.installed) allInstalled = false
    else if (i.candidate && i.candidate !== i.installed && !update) update = { version: i.installed, latest: i.candidate }
  }
  if (!allInstalled) return { status: 'missing' }
  if (update) return { status: 'update', ...update }
  return { status: 'installed', version: first?.installed }
}

async function checkOne(distro: string, items: BulkItem[]): Promise<BulkCheckResult> {
  // 1. Rodzina i domyslny uzytkownik (powloka uzytkownika laduje .bashrc, np. nvm).
  const userChecks = items.filter((i) => !i.npm && (i.check || (i.custom && !i.url)))
  const npmItems = items.filter((i) => i.npm)
  const userScript = [
    FAMILY_SCRIPT,
    ...userChecks.map((i, n) => (i.check ? `( ${i.check} ) >/dev/null 2>&1 && echo C ${n}` : '')),
    npmItems.length
      ? `if command -v npm >/dev/null; then echo NPM; npm ls -g --depth=0 --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let j={};try{j=JSON.parse(s)}catch{};for(const[n,v] of Object.entries(j.dependencies||{}))console.log("V "+n+" "+(v.version||""))})'
for p in ${npmItems.map((i) => q(i.npm!)).join(' ')}; do ( l=$(timeout 25 npm view "$p" version 2>/dev/null | tail -1); echo "L $p $l" ) & done; wait; fi`
      : ''
  ].join('\n')
  const ur = await capture(distro, userScript, false, 120000)
  if (!ur.ok) return { distro, family: null, items: {}, error: ur.raw.trim() || tr('Nie udało się sprawdzić dystrybucji.') }
  const lines = ur.text.split(/\r?\n/)
  const famLine = lines.find((l) => l.startsWith('F '))?.slice(2).trim()
  const family: Family | null = famLine === 'debian' || famLine === 'arch' ? famLine : null
  const okChecks = new Set(lines.filter((l) => l.startsWith('C ')).map((l) => Number(l.slice(2))))
  const hasNpm = lines.includes('NPM')
  const npmVer = new Map<string, string>()
  const npmLatest = new Map<string, string>()
  for (const l of lines) {
    const m = l.match(/^([VL]) (\S+) ?(\S*)/)
    if (m) (m[1] === 'V' ? npmVer : npmLatest).set(m[2], m[3])
  }

  // 2. Pakiety systemowe (root, z odswiezeniem listy).
  const sysItems = items.filter((i) => specFor(i, family))
  let info = new Map<string, { installed?: string; candidate?: string }>()
  if (family && sysItems.length) {
    const names = [...new Set(sysItems.flatMap((i) => tokens(specFor(i, family)).flatMap((t) => t.alts)))]
    const list = names.map(q).join(' ')
    if (family === 'debian') {
      const r = await capture(distro, `export DEBIAN_FRONTEND=noninteractive; apt-get update -qq >/dev/null 2>&1; LC_ALL=C apt-cache policy ${list}`, true, 300000)
      if (!r.ok) return { distro, family, items: {}, error: r.raw.trim() || tr('Nie udało się sprawdzić pakietów.') }
      info = parseAptPolicy(r.text)
    } else {
      const r = await capture(distro, `pacman -Sy --noconfirm >/dev/null 2>&1; echo @@Q; LC_ALL=C pacman -Q ${list}; echo @@SI; LC_ALL=C pacman -Si ${list}`, true, 300000)
      if (!r.ok) return { distro, family, items: {}, error: r.raw.trim() || tr('Nie udało się sprawdzić pakietów.') }
      const [, qOut = '', siOut = ''] = r.text.split(/@@Q|@@SI/)
      info = parsePacman(qOut, siOut)
    }
  }

  const res: Record<string, BulkCheck> = {}
  for (const item of items) {
    const spec = specFor(item, family)
    if (spec) res[item.id] = pkgStatus(tokens(spec), info)
    else if (item.npm) {
      const v = npmVer.get(item.npm)
      const l = npmLatest.get(item.npm)
      if (!hasNpm) res[item.id] = { status: 'missing', note: tr('Node.js zostanie doinstalowany') }
      else if (!v) res[item.id] = { status: 'missing', latest: l || undefined }
      else if (l && l !== v) res[item.id] = { status: 'update', version: v, latest: l }
      else res[item.id] = { status: l ? 'installed' : 'present', version: v }
    } else if (item.url) {
      const ext = linkKind(item.url)
      if ((ext === 'deb' && family !== 'debian') || (ext === 'pkg' && family !== 'arch')) res[item.id] = { status: 'unavailable', note: tr('Ten plik nie pasuje do tej dystrybucji') }
      else if (item.check && okChecks.has(userChecks.indexOf(item))) res[item.id] = { status: 'present' }
      else res[item.id] = { status: 'missing' }
    } else if (item.script) {
      const n = userChecks.indexOf(item)
      if (item.check && okChecks.has(n)) res[item.id] = { status: 'present' }
      else res[item.id] = { status: 'missing' }
    } else {
      res[item.id] = { status: 'unavailable', note: family ? tr('Brak w tej rodzinie dystrybucji') : tr('Nieobsługiwany menedżer pakietów') }
    }
  }
  return { distro, family, items: res }
}

export async function check(distros: string[], items: BulkItem[]): Promise<BulkCheckResult[]> {
  distros.forEach(checkDistro)
  items.forEach(validate)
  return Promise.all(distros.map((d) => checkOne(d, items).catch((e) => ({ distro: d, family: null, items: {}, error: String(e?.message ?? e) }) as BulkCheckResult)))
}

// ---------- Instalacja ----------

function linkKind(url: string): 'deb' | 'pkg' | 'sh' | 'appimage' | 'other' {
  const path = url.split(/[?#]/)[0].toLowerCase()
  if (path.endsWith('.deb')) return 'deb'
  if (/\.pkg\.tar\.(zst|xz|gz)$/.test(path)) return 'pkg'
  if (path.endsWith('.sh')) return 'sh'
  if (path.endsWith('.appimage')) return 'appimage'
  return 'other'
}

/** Funkcje powloki wybierajace pierwszy dostepny pakiet z "a|b" i pomijajace brakujace opcjonalne. */
function pickScript(fam: Family, spec: string): string {
  const have =
    fam === 'debian'
      ? `have() { [ -n "$(apt-cache policy "$1" 2>/dev/null | awk '/Candidate:/ && $2 != "(none)" {print 1}')" ]; }`
      : `have() { pacman -Si "$1" >/dev/null 2>&1 || pacman -Qq "$1" >/dev/null 2>&1; }`
  const list = tokens(spec)
    .map((t) => q(t.alts.join('|') + (t.optional ? '?' : '')))
    .join(' ')
  return `${have}
P=""
for t in ${list}; do
  o=0; case "$t" in *\\?) o=1; t=\${t%\\?};; esac
  x=""; for a in $(echo "$t" | tr '|' ' '); do if have "$a"; then x=$a; break; fi; done
  if [ -n "$x" ]; then P="$P $x"; elif [ $o = 0 ]; then echo ${q(tr('Pakietu {0} nie ma w repozytoriach', '@@T@@'))} | sed "s/@@T@@/$t/" >&2; exit 8; fi
done`
}

function pkgInstall(fam: Family, spec: string): string {
  return fam === 'debian'
    ? `export DEBIAN_FRONTEND=noninteractive\n${pickScript(fam, spec)}\n[ -z "$P" ] && exit 0\napt-get install -y -o APT::Status-Fd=1 -o Dpkg::Use-Pty=0 $P`
    : `${pickScript(fam, spec)}\n[ -z "$P" ] && exit 0\npacman -S --noconfirm --needed $P`
}

interface Run {
  label: string
  user: string
  script: string
  /** zakres procentow pozycji, ktory zajmuje ten krok */
  from: number
  to: number
}

function steps(item: BulkItem, action: BulkAction, fam: Family | null, user: string): Run[] {
  const sysSpec = specFor(item, fam)
  if (sysSpec && fam) return [{ label: item.name, user: 'root', script: pkgInstall(fam, sysSpec), from: 0, to: 100 }]
  const out: Run[] = []
  if (item.npm) {
    const pkg = q(item.npm + '@latest')
    out.push({ label: `npm install -g ${item.npm}`, user, script: `command -v npm >/dev/null || exit 43\nP=$(npm prefix -g)\nif [ -w "$P/lib/node_modules" ] || { [ ! -e "$P/lib/node_modules" ] && [ -w "$P" ]; }; then npm install -g ${pkg}; else exit 42; fi`, from: 0, to: 100 })
    return out
  }
  if (item.deps && fam) out.push({ label: tr('Zależności'), user: 'root', script: pkgInstall(fam, item.deps), from: 0, to: 20 })
  if (item.url) {
    const kind = linkKind(item.url)
    const file = decodeURIComponent(item.url.split(/[?#]/)[0].split('/').pop() || 'download').replace(/[^A-Za-z0-9._+-]/g, '_') || 'download'
    const dl = `set -e\nmkdir -p /tmp/omnitux-dl\nF=/tmp/omnitux-dl/${q(file)}\ncurl -fL --progress-bar -o "$F" ${q(item.url)}\nchmod a+r "$F"\nH=$(getent passwd "$OMNITUX_USER" | cut -d: -f6)\n`
    const tail: Record<typeof kind, string> = {
      deb: `export DEBIAN_FRONTEND=noninteractive\napt-get install -y -o APT::Status-Fd=1 -o Dpkg::Use-Pty=0 "$F"`,
      pkg: `pacman -U --noconfirm "$F"`,
      sh: `if [ -n "$H" ] && [ "$OMNITUX_USER" != root ]; then su - "$OMNITUX_USER" -c "bash '$F'"; else bash "$F"; fi`,
      appimage: `D="\${H:-/root}/Applications"; mkdir -p "$D"; install -m 755 "$F" "$D/"; [ -n "$H" ] && chown -R "$OMNITUX_USER": "$D"; echo "$D/$(basename "$F")"`,
      other: `D="\${H:-/root}/Downloads"; mkdir -p "$D"; cp "$F" "$D/"; [ -n "$H" ] && chown "$OMNITUX_USER": "$D/$(basename "$F")"; echo "$D/$(basename "$F")"`
    }
    out.push({ label: item.url, user: 'root', script: dl + tail[kind], from: out.length ? 20 : 0, to: 100 })
    return out
  }
  if (item.script) {
    const s = action === 'update' && item.update ? item.update : item.script
    out.push({ label: item.name, user: item.root ? 'root' : user, script: s, from: out.length ? 20 : 0, to: item.post ? 90 : 100 })
  }
  if (item.post) out.push({ label: tr('Konfiguracja'), user: 'root', script: item.post, from: 90, to: 100 })
  return out
}

let current: { job: number; cancelled: boolean; child: ChildProcess | null; distro: string } | null = null

export function run(sender: WebContents, plans: BulkPlan[]): number {
  if (current) throw new Error(tr('Instalacja już trwa.'))
  plans.forEach((p) => {
    checkDistro(p.distro)
    p.items.forEach((i) => validate(i.item))
  })
  const job = nextJobId()
  const state: BulkState = {
    job,
    running: true,
    cancelled: false,
    overall: 0,
    speed: 0,
    phase: '',
    log: '',
    distros: plans.map((p) => ({ name: p.distro, items: p.items.map(({ item, action }) => ({ id: item.id, name: item.name, action, state: 'queued' as const, percent: 0 })) }))
  }
  current = { job, cancelled: false, child: null, distro: '' }
  const me = current
  taskBegin(job, { kind: 'bulk', title: tr('Zestaw pakietów ({0})', plans.reduce((n, p) => n + p.items.length, 0)), distro: plans.length === 1 ? plans[0].distro : undefined, cancel: () => cancel(job) })
  const total = plans.reduce((n, p) => n + p.items.length, 0) || 1
  let doneUnits = 0
  let curPct = 0
  let timer: NodeJS.Timeout | null = null
  const emit = (now = false) => {
    state.overall = Math.min(100, ((doneUnits + Math.max(0, curPct) / 100) / total) * 100)
    if (now) {
      if (timer) clearTimeout(timer)
      timer = null
      if (!sender.isDestroyed()) sender.send('bulk:state', state)
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null
        if (!sender.isDestroyed()) sender.send('bulk:state', state)
      }, 250)
    }
    taskUpdate(job, { percent: state.overall, speed: state.speed || undefined, detail: state.phase })
  }
  const out = (s: string) => {
    state.log = (state.log + s.replace(/\0/g, '')).slice(-30000)
    emit()
  }

  const exec = (distro: string, user: string, script: string, onLine: (l: string) => void): Promise<number> =>
    new Promise((resolve) => {
      const wrapped = `echo $$ > /tmp/omnitux-bulk-$(id -u).pid\nset -o pipefail\n${script}`
      const args = ['-d', distro, '-u', user, '--exec', 'setsid', '-w', 'bash', user === 'root' ? '-c' : '-ic', wrapped]
      const child = spawn('wsl.exe', args, { windowsHide: true, env: ENV })
      me.child = child
      let buf = ''
      const feed = (d: Buffer) => {
        const s = String(d).replace(/\0/g, '')
        out(s.replace(/^((dl|pm)status:|bash: (cannot set terminal process group|no job control)).*\r?\n?/gm, ''))
        buf += s
        const parts = buf.split(/\r\n|\r|\n/)
        buf = parts.pop() ?? ''
        parts.forEach(onLine)
        if (buf.includes('%')) onLine(buf)
      }
      child.stdout.on('data', feed)
      child.stderr.on('data', feed)
      child.on('error', (e) => {
        out(`${e.message}\n`)
        resolve(1)
      })
      child.on('close', (code) => {
        me.child = null
        resolve(code ?? 1)
      })
    })

  ;(async () => {
    for (let di = 0; di < plans.length; di++) {
      const plan = plans[di]
      const ds = state.distros[di]
      if (me.cancelled) break
      me.distro = plan.distro
      state.phase = tr('{0}: przygotowanie', plan.distro)
      emit(true)
      const info = await capture(plan.distro, `${FAMILY_SCRIPT}; id -un`, false, 60000)
      const fam = (info.text.match(/^F (debian|arch)/m)?.[1] ?? null) as Family | null
      let user = info.text.trim().split(/\r?\n/).pop()?.trim() ?? 'root'
      if (!USER_RE.test(user)) user = 'root'

      // Predkosc pobierania: licznik bajtow interfejsow sieciowych w maszynie WSL.
      const sampler = spawn('wsl.exe', ['-d', plan.distro, '--exec', 'sh', '-c', `while :; do awk '/:/ && $1!="lo:" {s+=$2} END {print "RX", s}' /proc/net/dev || exit; sleep 1; done`], { windowsHide: true, env: ENV })
      let lastRx = -1
      let lastT = 0
      sampler.stdout.on('data', (d) => {
        for (const m of String(d).matchAll(/RX (\d+)/g)) {
          const rx = Number(m[1])
          const t = Date.now()
          if (lastRx >= 0 && t > lastT) state.speed = Math.max(0, ((rx - lastRx) * 1000) / (t - lastT))
          lastRx = rx
          lastT = t
          emit()
        }
      })
      sampler.on('error', () => {})

      if (fam && plan.items.some(({ item }) => specFor(item, fam) || item.deps)) {
        state.phase = tr('{0}: odświeżanie listy pakietów', plan.distro)
        out(`\n>>> ${plan.distro}: ${fam === 'debian' ? 'apt-get update' : 'pacman -Sy'}\n`)
        await exec(plan.distro, 'root', fam === 'debian' ? 'apt-get update' : 'pacman -Sy --noconfirm', () => {})
      }

      for (let ii = 0; ii < plan.items.length; ii++) {
        const { item, action } = plan.items[ii]
        const st = ds.items[ii]
        if (me.cancelled) break
        st.state = 'running'
        st.percent = 0
        curPct = 0
        state.phase = `${plan.distro}: ${item.name}`
        out(`\n>>> [${plan.distro}] ${action === 'update' ? tr('Aktualizacja') : tr('Instalacja')}: ${item.name}\n`)
        emit(true)
        let ok = true
        const runs = steps(item, action, fam, user)
        if (!runs.length) {
          ok = false
          st.error = tr('Brak sposobu instalacji dla tej dystrybucji.')
        }
        for (const r of runs) {
          if (me.cancelled) break
          let indet = true
          let pkgTotal = 0
          let pkgDl = 0
          const setPct = (p: number) => {
            indet = false
            st.percent = Math.round(r.from + ((r.to - r.from) * Math.min(100, Math.max(0, p))) / 100)
            curPct = st.percent
            emit()
          }
          const onLine = (l: string) => {
            let m: RegExpMatchArray | null
            if ((m = l.match(/^dlstatus:[^:]*:([\d.]+):/))) setPct(Number(m[1]) * 0.5)
            else if ((m = l.match(/^pmstatus:[^:]*:([\d.]+):/))) setPct(50 + Number(m[1]) * 0.5)
            else if ((m = l.match(/^Packages \((\d+)\)/))) pkgTotal = Number(m[1])
            else if (pkgTotal && /\bdownloading\b/.test(l)) setPct((++pkgDl / pkgTotal) * 50)
            else if ((m = l.match(/^\(\s*(\d+)\/(\d+)\) (installing|upgrading|reinstalling)/))) setPct(50 + (Number(m[1]) / Number(m[2])) * 50)
            else if (item.url && (m = l.match(/(\d{1,3}(?:[.,]\d)?)\s*%\s*$/))) setPct(Number(m[1].replace(',', '.')) * 0.7)
          }
          if (indet) {
            st.percent = -1
            emit()
          }
          const prefix = `export OMNITUX_USER=${q(user)}\n`
          let code = await exec(plan.distro, r.user, prefix + r.script, onLine)
          if (code === 43 && fam && !me.cancelled) {
            out(`\n>>> ${tr('Instalacja Node.js')}\n`)
            code = await exec(plan.distro, 'root', pkgInstall(fam, 'nodejs npm'), () => {})
            if (code === 0) code = await exec(plan.distro, r.user, prefix + r.script, onLine)
          }
          if (code === 42 && !me.cancelled) code = await exec(plan.distro, 'root', `npm install -g ${q(item.npm + '@latest')}`, onLine)
          if (code !== 0) {
            ok = false
            if (!me.cancelled) st.error = code === 8 ? tr('Brak pakietu w repozytoriach.') : code === 43 ? tr('Brak Node.js (npm).') : tr('Polecenie zakończyło się kodem {0}', code)
            break
          }
          if (indet) setPct(100)
        }
        st.state = me.cancelled ? 'cancelled' : ok ? 'done' : 'failed'
        if (ok) st.percent = 100
        else if (st.percent < 0) st.percent = 0
        doneUnits++
        curPct = 0
        emit(true)
      }
      sampler.kill()
      state.speed = 0
    }
    // Pozostale pozycje po anulowaniu.
    for (const d of state.distros) for (const i of d.items) if (i.state === 'queued') i.state = 'cancelled'
    state.running = false
    state.cancelled = me.cancelled
    state.phase = ''
    state.overall = me.cancelled ? state.overall : 100
    log('bulk', job, 'done', me.cancelled ? 'cancelled' : 'finished')
    const failed = state.distros.flatMap((d) => d.items).filter((i) => i.state === 'failed').length
    taskEnd(job, !failed, failed ? tr('Błędy: {0}', failed) : undefined)
    current = null
    if (!sender.isDestroyed()) sender.send('bulk:state', state)
    if (timer) clearTimeout(timer)
  })().catch((e) => {
    log('bulk', job, 'error', String(e))
    taskEnd(job, false, String(e?.message ?? e))
    current = null
    state.running = false
    state.log += `\n${String(e?.message ?? e)}\n`
    if (!sender.isDestroyed()) sender.send('bulk:state', state)
  })
  return job
}

export async function cancel(job: number): Promise<void> {
  const c = current
  if (!c || c.job !== job || c.cancelled) return
  c.cancelled = true
  const distro = c.distro
  c.child?.kill()
  if (!distro) return
  // Zabicie wsl.exe nie zawsze zatrzymuje proces w Linuksie: konczymy cala grupe procesow i sprzatamy po menedzerze pakietow.
  await capture(
    distro,
    `for s in TERM KILL; do for f in /tmp/omnitux-bulk-*.pid; do [ -f "$f" ] && kill -$s -- -"$(cat "$f")" 2>/dev/null; done; sleep 1; done
rm -f /tmp/omnitux-bulk-*.pid
if command -v dpkg >/dev/null; then pgrep -x 'apt-get|dpkg' >/dev/null || DEBIAN_FRONTEND=noninteractive dpkg --configure -a; fi
if command -v pacman >/dev/null; then pgrep -x pacman >/dev/null || rm -f /var/lib/pacman/db.lck; fi`,
    true,
    120000
  )
}

// ---------- Wlasne pozycje ----------

const customFile = () => join(app.getPath('userData'), 'bulk-custom.json')

export async function loadCustom(): Promise<BulkItem[]> {
  try {
    const list = JSON.parse(await readFile(customFile(), 'utf8'))
    return Array.isArray(list) ? list.filter((i) => i && typeof i.id === 'string' && typeof i.name === 'string').map((i) => ({ ...i, custom: true })) : []
  } catch {
    return []
  }
}

export async function saveCustom(items: BulkItem[]): Promise<void> {
  items.forEach(validate)
  await writeFile(customFile(), JSON.stringify(items.map((i) => ({ ...i, custom: true })), null, 2), 'utf8')
}
