import { statfs } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import type { WebContents } from 'electron'
import type { OpResult, WslReadiness } from '../shared/types'
import { nextJobId } from './gui'
import { exec } from './isoinstall'
import { log } from './log'
import { powershell } from './system'
import { taskSender } from './tasks'
import { tr } from './i18n'

/**
 * Sprawdzenie, czy komputer jest gotowy na WSL 2, i instalacja WSL z aplikacji.
 * Stan czytamy z CIM i rejestru (a nie z tekstow wsl.exe), bo te zaleza od jezyka Windows.
 */
const CHECK_PS = [
  '$ProgressPreference = "SilentlyContinue"',
  '$cs = Get-CimInstance Win32_ComputerSystem',
  '$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1',
  '$f = @{}; Get-CimInstance Win32_OptionalFeature -Filter "Name=\'VirtualMachinePlatform\' OR Name=\'Microsoft-Windows-Subsystem-Linux\'" | ForEach-Object { $f[$_.Name] = $_.InstallState }',
  '$rb = (Test-Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending")',
  '@{ hyp = [bool]$cs.HypervisorPresent; virt = [bool]$cpu.VirtualizationFirmwareEnabled; vmp = $f["VirtualMachinePlatform"]; reboot = $rb } | ConvertTo-Json -Compress'
].join('\n')

export async function wslReadiness(): Promise<WslReadiness> {
  const base: WslReadiness = { state: 'missing', version: null, virtualization: null, vmPlatform: null, rebootPending: false }
  if (process.platform !== 'win32') return base
  const [ver, ps] = await Promise.all([exec('wsl.exe', ['--version']), powershell(CHECK_PS, 40000)])
  const version = ver.code === 0 ? (ver.text.match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1] ?? null) : null
  let hyp = false
  try {
    const j = JSON.parse(ps.stdout.trim())
    hyp = !!j.hyp
    // Gdy dziala hipernadzorca, procesor zglasza "wylaczone", choc wirtualizacja jest wlaczona.
    base.virtualization = hyp || !!j.virt
    base.vmPlatform = typeof j.vmp === 'number' ? j.vmp === 1 : null
    base.rebootPending = !!j.reboot
  } catch {
    log('wslReadiness', ps.stderr.slice(0, 300))
  }
  base.version = version
  if (version) {
    if (base.virtualization === false) base.state = 'no-virtualization'
    else if (base.vmPlatform === false) base.state = base.rebootPending ? 'reboot' : 'missing'
    else if (!hyp && base.vmPlatform && base.rebootPending) base.state = 'reboot'
    else base.state = 'ready'
  } else if (base.virtualization === false) base.state = 'no-virtualization'
  else {
    // Stare WSL z systemu (bez "wsl --version") odpowiada na --status; brak WSL konczy sie bledem.
    const st = await exec('wsl.exe', ['--status'])
    base.state = st.code === 0 ? 'outdated' : 'missing'
  }
  return base
}

/** Wolne miejsce na dysku z podanym folderem (sam folder moze jeszcze nie istniec). */
export async function freeSpace(folder: string): Promise<number | null> {
  let d = String(folder)
  while (d && !existsSync(d) && dirname(d) !== d) d = dirname(d)
  try {
    const s = await statfs(d)
    return Number(s.bavail) * Number(s.bsize)
  } catch {
    return null
  }
}

/** Instalacja (albo naprawa) WSL: skladniki Windows, potem pakiet WSL. Bez zadnej dystrybucji. */
export function installWsl(sender: WebContents): number {
  const id = nextJobId()
  const send = taskSender(sender, id, { kind: 'wsl-update', title: tr('Instalacja WSL') }, [tr('Składniki Windows'), tr('Pobieranie i instalacja WSL')])
  const out = (s: string) => send('job:output', s)
  ;(async () => {
    try {
      send('job:step', 0, 'running')
      let reboot = false
      for (const f of ['Microsoft-Windows-Subsystem-Linux', 'VirtualMachinePlatform']) {
        const r = await exec('dism.exe', ['/online', '/enable-feature', `/featurename:${f}`, '/all', '/norestart', '/quiet'])
        // 3010 = wlaczone, potrzebny restart.
        if (r.code === 3010) reboot = true
        else if (r.code !== 0) throw new Error(tr('Nie udało się włączyć składnika Windows {0} (kod {1}). Uruchom aplikację jako administrator.', f, r.code))
        out(`${f}: OK\n`)
      }
      send('job:step', 0, 'ok')
      send('job:step', 1, 'running')
      // Najpierw zwykla droga (Microsoft Store), potem pobranie z GitHuba Microsoftu, a na starszych Windows samo "--update".
      const tries = [['--install', '--no-distribution'], ['--install', '--no-distribution', '--web-download'], ['--update'], ['--update', '--web-download']]
      let ok = false
      for (const args of tries) {
        out(`\n> wsl ${args.join(' ')}\n`)
        const r = await exec('wsl.exe', args, out)
        ok = (await exec('wsl.exe', ['--version'])).code === 0
        if (ok) break
        log('wsl install', args.join(' '), r.code, r.text.slice(-300))
      }
      if (!ok && !reboot) throw new Error(tr('Windows nie zainstalował WSL. Szczegóły są w dzienniku.'))
      if (ok) await exec('wsl.exe', ['--set-default-version', '2'])
      send('job:step', 1, 'ok')
      out(reboot ? tr('Gotowe. Uruchom komputer ponownie, żeby dokończyć instalację WSL.\n') : tr('Gotowe.\n'))
      send('job:done', { ok: true, reboot })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      log('wsl install', msg)
      send('job:done', { ok: false, error: msg })
    }
  })()
  return id
}

/** Restart komputera na prosbe uzytkownika; po zalogowaniu aplikacja otworzy sie sama (jednorazowo). */
export async function restartWindows(): Promise<OpResult> {
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
  await exec('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce', '/v', 'OMNITUX', '/t', 'REG_SZ', '/d', `"${exe}"`, '/f'])
  const r = await exec('shutdown.exe', ['/r', '/t', '5'])
  return r.code === 0 ? { ok: true } : { ok: false, error: r.text.trim() || tr('Windows odmówił ponownego uruchomienia.') }
}

