import { execFile, spawn, type ChildProcess } from 'node:child_process'
import type { WebContents } from 'electron'
import type { PackageInfo, PackageSource } from '../shared/types'
import { nextJobId } from './gui'
import { log } from './log'
import { tr } from './i18n'
import { isCancelled, killLinux, taskSender, wrapLinux } from './tasks'

const ENV = { ...process.env, WSL_UTF8: '1' }
const NAME_RE = /^[A-Za-z0-9._-]+$/
const PKG_RE = /^[@A-Za-z0-9._+:/-]+$/

function check(distro: string) {
  if (!NAME_RE.test(distro)) throw new Error(tr('Nieprawidłowa nazwa dystrybucji.'))
}
function checkPkg(pkg: string) {
  if (!PKG_RE.test(pkg) || pkg.includes('..')) throw new Error(tr('Nieprawidłowa nazwa pakietu.'))
}

/**
 * Uruchamia skrypt w dystrybucji i zwraca tylko tekst miedzy znacznikami.
 * Powloka uzytkownika startuje jako interaktywna (bash -i), zeby zaladowac .bashrc (np. nvm dla npm).
 * Smieci z .bashrc nie psuja wyniku dzieki znacznikom.
 */
export function capture(distro: string, script: string, asRoot = false, timeoutMs = 60000): Promise<{ ok: boolean; text: string; raw: string }> {
  const wrapped = `echo @@OMNITUX_BEGIN@@; { ${script}\n} 2>/dev/null; echo @@OMNITUX_END@@`
  const args = asRoot ? ['-d', distro, '-u', 'root', '--exec', 'bash', '-c', wrapped] : ['-d', distro, '--exec', 'bash', '-ic', wrapped]
  return new Promise((resolve) => {
    execFile('wsl.exe', args, { timeout: timeoutMs, windowsHide: true, env: ENV, maxBuffer: 50 * 1024 * 1024 }, (error, stdout, stderr) => {
      const out = String(stdout ?? '').replace(/\0/g, '')
      const m = out.match(/@@OMNITUX_BEGIN@@\r?\n([\s\S]*?)@@OMNITUX_END@@/)
      resolve({ ok: !!m, text: m ? m[1] : '', raw: (out + String(stderr ?? '')).replace(/\0/g, '').slice(-2000) || (error?.message ?? '') })
    })
  })
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export async function availableSources(distro: string): Promise<PackageSource[]> {
  check(distro)
  const r = await capture(
    distro,
    `command -v dpkg-query >/dev/null && echo apt
command -v pacman >/dev/null && echo pacman
command -v npm >/dev/null && echo npm
command -v pip3 >/dev/null && echo pip
command -v pipx >/dev/null && echo pipx
command -v cargo >/dev/null && echo cargo
[ -d "$HOME/.npm/_npx" ] && echo npx`
  )
  if (!r.ok) throw new Error(r.raw.trim() || tr('Nie udało się sprawdzić dystrybucji.'))
  return r.text.split(/\r?\n/).filter(Boolean) as PackageSource[]
}

const LIST: Record<PackageSource, { script: string; root?: boolean }> = {
  // Tylko pakiety instalowane recznie, bez setek zaleznosci systemu.
  apt: { script: `comm -12 <(apt-mark showmanual | sort -u) <(dpkg-query -W -f='\${Package}\\n' | sort -u) | xargs -r dpkg-query -W -f='\${Package}\\t\${Version}\\t\\n'` },
  pacman: { script: `pacman -Qe | awk '{print $1 "\\t" $2 "\\t"}'` },
  npm: { script: `R=$(npm root -g); for d in "$R"/* "$R"/@*/*; do [ -f "$d/package.json" ] || continue; n=$(node -p "require('$d/package.json').name"); v=$(node -p "require('$d/package.json').version"); printf '%s\\t%s\\t%s\\n' "$n" "$v" "$d"; done` },
  pip: { script: `pip3 list --user --format=freeze 2>/dev/null | awk -F'==' '{print $1 "\\t" $2 "\\t"}'` },
  pipx: { script: `for d in "\${PIPX_HOME:-$HOME/.local/share/pipx}"/venvs/*/; do [ -d "$d" ] || continue; n=$(basename "$d"); v=$("$d/bin/python" -m pip show "$n" 2>/dev/null | awk '/^Version:/{print $2}'); printf '%s\\t%s\\t%s\\n' "$n" "$v" "\${d%/}"; done` },
  cargo: { script: `cargo install --list | awk '/^[^ ]/{sub(":","",$2); sub("^v","",$2); print $1 "\\t" $2 "\\t"}'` },
  npx: { script: `for p in "$HOME"/.npm/_npx/*/; do [ -f "$p/package.json" ] || continue; node -e 'const p=process.argv[1];const j=require(p+"/package.json");for(const [n,v] of Object.entries(j.dependencies||{}))console.log(n+"\\t"+String(v).replace(/^[\\^~]/,"")+"\\t"+p)' "\${p%/}"; done` }
}

export async function listPackages(distro: string, source: PackageSource): Promise<PackageInfo[]> {
  check(distro)
  const def = LIST[source]
  if (!def) throw new Error(tr('Nieznane źródło pakietów.'))
  const r = await capture(distro, def.script, def.root, 120000)
  if (!r.ok) throw new Error(r.raw.trim() || tr('Nie udało się odczytać listy pakietów.'))
  const seen = new Set<string>()
  const list: PackageInfo[] = []
  for (const line of r.text.split(/\r?\n/)) {
    const [name, version, location] = line.split('\t')
    if (!name || seen.has(name + location)) continue
    seen.add(name + location)
    list.push({ name: name.trim(), version: (version ?? '').trim(), location: location?.trim() || null })
  }
  return list.sort((a, b) => a.name.localeCompare(b.name))
}

// ---------- Aktualizacje ----------

/** Skrypty wypisujace "nazwa<TAB>najnowsza_wersja" dla pakietow z nowsza wersja. */
const OUTDATED: Partial<Record<PackageSource, { script: string; refresh?: string; root?: boolean }>> = {
  apt: {
    root: true,
    refresh: 'apt-get update -qq >/dev/null 2>&1;',
    script: `apt list --upgradable 2>/dev/null | awk -F'[/ ]' 'NR>1 && NF>2 {print $1 "\t" $3}'`
  },
  pacman: {
    root: true,
    script: `if command -v checkupdates >/dev/null; then checkupdates; else [ -n "$OMNITUX_REFRESH" ] && pacman -Sy >/dev/null 2>&1; pacman -Qu; fi | awk '{print $1 "\t" $4}'`
  },
  npm: {
    script: `npm outdated -g --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let j={};try{j=JSON.parse(s||"{}")}catch{};for(const[n,v] of Object.entries(j))if(v.latest&&v.latest!==v.current)console.log(n+"\t"+v.latest)})'`
  },
  pip: {
    script: `pip3 list --user --outdated --format=json 2>/dev/null | python3 -c 'import json,sys\ntry: d=json.load(sys.stdin)\nexcept Exception: d=[]\nfor p in d: print(p["name"]+"\t"+p["latest_version"])'`
  },
  pipx: {
    script: `for d in "\${PIPX_HOME:-$HOME/.local/share/pipx}"/venvs/*/; do [ -d "$d" ] || continue; n=$(basename "$d"); "$d/bin/python" -m pip list --outdated --format=json 2>/dev/null | N="$n" python3 -c 'import json,os,sys\ntry: d=json.load(sys.stdin)\nexcept Exception: d=[]\nfor p in d:\n    if p["name"].lower().replace("_","-")==os.environ["N"].lower().replace("_","-"): print(os.environ["N"]+"\t"+p["latest_version"])'; done`
  },
  cargo: {
    script: `cargo install --list | awk '/^[^ ]/{sub(":","",$2); sub("^v","",$2); print $1, $2}' | while read -r n v; do l=$(cargo search "$n" --limit 1 2>/dev/null | awk -F'"' -v n="$n" '$0 ~ "^"n" = " {print $2}'); [ -n "$l" ] && [ "$l" != "$v" ] && printf '%s\t%s\n' "$n" "$l"; done`
  }
}

export async function outdatedPackages(distro: string, source: PackageSource, refresh: boolean): Promise<Record<string, string>> {
  check(distro)
  const def = OUTDATED[source]
  if (!def) return {}
  const script = `${refresh ? 'export OMNITUX_REFRESH=1; ' + (def.refresh ?? '') : ''} ${def.script}`
  const r = await capture(distro, script, def.root, 300000)
  if (!r.ok) throw new Error(r.raw.trim() || tr('Nie udało się sprawdzić aktualizacji.'))
  const out: Record<string, string> = {}
  for (const line of r.text.split(/\r?\n/)) {
    const [name, latest] = line.split('\t')
    if (name?.trim() && latest?.trim()) out[name.trim()] = latest.trim()
  }
  return out
}

/** Aktualizuje wskazane pakiety (kazdy jako osobny krok z postepem). */
export function updatePackages(sender: WebContents, distro: string, source: PackageSource, names: string[]): number {
  check(distro)
  if (!names.length) throw new Error(tr('Brak pakietów do aktualizacji.'))
  names.forEach(checkPkg)
  const user = (script: string): Step => ({ label: script, args: ['-d', distro, '--exec', 'bash', '-ic', script] })
  const root = (script: string): Step => ({ label: script, args: ['-d', distro, '-u', 'root', '--exec', 'bash', '-lc', `export DEBIAN_FRONTEND=noninteractive; ${script}`] })
  const all = names.map(q).join(' ')
  let steps: Step[]
  switch (source) {
    case 'apt':
      steps = [root(`apt-get install --only-upgrade -y ${all}`)]
      break
    case 'pacman':
      // Bez -Sy lokalna baza moze byc starsza niz lista z checkupdates i pacman nic by nie zrobil.
      steps = [root(`pacman -Sy --noconfirm && pacman -S --noconfirm --needed ${all}`)]
      break
    case 'npm':
      steps = names.map((n) => user(`npm install -g ${q(n + '@latest')}`))
      break
    case 'pip':
      steps = names.map((n) => user(`pip3 install --user -U ${q(n)} || pip3 install --user -U --break-system-packages ${q(n)}`))
      break
    case 'pipx':
      steps = names.map((n) => user(`pipx upgrade ${q(n)}`))
      break
    case 'cargo':
      steps = names.map((n) => user(`cargo install ${q(n)}`))
      break
    default:
      throw new Error(tr('Tego źródła nie da się aktualizować.'))
  }
  return runSteps(sender, steps, false, tr('Aktualizacja pakietów ({0})', names.length))
}

/** Gdzie lezy pakiet: foldery i pliki wykonywalne. */
export async function packageDetails(distro: string, source: PackageSource, pkg: string): Promise<string> {
  check(distro)
  checkPkg(pkg)
  const p = q(pkg)
  const scripts: Record<PackageSource, string> = {
    apt: `dpkg -L ${p} | grep -E '^/(usr/(s?bin|lib|share/[^/]+)|opt|etc)/[^/]+$' | head -60; echo; echo "Plików razem: $(dpkg -L ${p} | wc -l)"`,
    pacman: `pacman -Qlq ${p} | grep -vE '/$' | head -60; echo; echo "Plików razem: $(pacman -Qlq ${p} | wc -l)"`,
    npm: `echo "Folder: $(npm root -g)/${pkg}"; echo; echo "Polecenia:"; ls -l "$(npm prefix -g)/bin" 2>/dev/null | grep -F "/${pkg}/" | awk '{print "  " $9 " -> " $11}'`,
    pip: `pip3 show -f ${p} | sed -n '1,/^Files:/p'`,
    pipx: `pipx list --short 2>/dev/null | grep -F ${p}; echo "Folder: \${PIPX_HOME:-$HOME/.local/share/pipx}/venvs/${pkg}"; echo; ls -1 "\${PIPX_HOME:-$HOME/.local/share/pipx}/venvs/${pkg}/bin" 2>/dev/null | head -30`,
    cargo: `cargo install --list | awk -v n=${p} '/^[^ ]/{s=($1==n)} s'; echo; echo "Pliki w: \${CARGO_HOME:-$HOME/.cargo}/bin"`,
    npx: `ls -d "$HOME"/.npm/_npx/*/node_modules/${pkg} 2>/dev/null`
  }
  const r = await capture(distro, scripts[source], false, 60000)
  if (!r.ok) throw new Error(r.raw.trim() || tr('Nie udało się odczytać szczegółów.'))
  return r.text.trim() || tr('Brak danych.')
}

// ---------- Zadania z podgladem na zywo ----------

interface Step {
  label: string
  args: string[]
}

/** Uruchamia kroki po kolei i wysyla wynik do okna (zdarzenia job:output / job:step / job:done). Da sie je anulowac. */
function runSteps(sender: WebContents, steps: Step[], stopOnError: boolean, title: string): number {
  const id = nextJobId()
  const tag = `job-${id}`
  const distro = steps[0]?.args[steps[0].args.indexOf('-d') + 1] ?? ''
  let child: ChildProcess | null = null
  const send = taskSender(
    sender,
    id,
    {
      kind: 'packages',
      title,
      distro,
      cancel: async () => {
        child?.kill()
        await killLinux(distro, tag)
      }
    },
    steps.map((s) => s.label)
  )
  ;(async () => {
    const failed: number[] = []
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]
      if (isCancelled(id)) {
        for (let j = i; j < steps.length; j++) send('job:step', j, 'skipped')
        break
      }
      send('job:output', `\n>>> [${i + 1}/${steps.length}] ${step.label}\n`)
      send('job:step', i, 'running')
      const code = await new Promise<number>((resolve) => {
        child = spawn('wsl.exe', wrapLinux(step.args, tag), { windowsHide: true, env: ENV })
        child.stdout!.on('data', (d) => send('job:output', String(d).replace(/\0/g, '')))
        child.stderr!.on('data', (d) => send('job:output', String(d).replace(/\0/g, '')))
        child.on('error', (err) => {
          send('job:output', `${err.message}\n`)
          resolve(1)
        })
        child.on('close', (c) => resolve(c ?? 1))
      })
      child = null
      send('job:step', i, code === 0 ? 'ok' : 'error')
      if (code !== 0) {
        failed.push(i)
        if (isCancelled(id)) {
          send('job:output', tr('!!! Anulowano\n'))
          for (let j = i + 1; j < steps.length; j++) send('job:step', j, 'skipped')
          break
        }
        send('job:output', tr('!!! Błąd (kod {0})\n', code))
        if (stopOnError) {
          for (let j = i + 1; j < steps.length; j++) send('job:step', j, 'skipped')
          break
        }
      }
    }
    log('steps', id, 'failed', failed)
    send('job:done', isCancelled(id) ? { ok: false, error: tr('Anulowano.') } : failed.length === 0 ? { ok: true } : { ok: false, error: tr('Błędy w komendach: {0}', failed.map((f) => f + 1).join(', ')) })
  })()
  return id
}

/**
 * Komendy uzytkownika, po jednej na wiersz. Puste wiersze i komentarze (#) sa pomijane.
 * Wiersz zaczynajacy sie od "sudo " idzie jako root (WSL nie zna hasla, wiec sudo by sie zawiesilo).
 */
export function parseCommands(text: string) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
}

export function runCommands(sender: WebContents, distro: string, text: string, stopOnError: boolean): number {
  check(distro)
  const steps: Step[] = parseCommands(text).map((line) => {
    const root = /^sudo\s+/.test(line)
    const cmd = root ? line.replace(/^sudo\s+(-\S+\s+)*/, '') : line
    const script = `export DEBIAN_FRONTEND=noninteractive; ${cmd}`
    return { label: line, args: root ? ['-d', distro, '-u', 'root', '--exec', 'bash', '-lc', script] : ['-d', distro, '--exec', 'bash', '-ic', script] }
  })
  return runSteps(sender, steps, stopOnError, tr('Komendy ({0})', steps.length))
}

export function removePackage(sender: WebContents, distro: string, source: PackageSource, pkg: string, location: string | null): number {
  check(distro)
  checkPkg(pkg)
  const p = q(pkg)
  const user = (script: string): Step => ({ label: script, args: ['-d', distro, '--exec', 'bash', '-ic', script] })
  const root = (script: string): Step => ({ label: script, args: ['-d', distro, '-u', 'root', '--exec', 'bash', '-lc', `export DEBIAN_FRONTEND=noninteractive; ${script}`] })
  let step: Step
  switch (source) {
    case 'apt':
      step = root(`apt-get remove -y ${p}`)
      break
    case 'pacman':
      step = root(`pacman -R --noconfirm ${p}`)
      break
    case 'npm':
      step = user(`npm uninstall -g ${p}`)
      break
    case 'pip':
      step = user(`pip3 uninstall -y ${p} || pip3 uninstall -y --break-system-packages ${p}`)
      break
    case 'pipx':
      step = user(`pipx uninstall ${p}`)
      break
    case 'cargo':
      step = user(`cargo uninstall ${p}`)
      break
    case 'npx':
      if (!location || !/\/\.npm\/_npx\/[0-9a-f]+$/.test(location)) throw new Error(tr('Nieprawidłowa ścieżka cache npx.'))
      step = user(`rm -rf ${q(location)} && echo "Usunięto ${location}"`)
      break
  }
  return runSteps(sender, [step], true, tr('Usuwanie {0}', pkg))
}
