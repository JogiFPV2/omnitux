# Urzadzenia USB w WSL przez usbipd-win (https://github.com/dorssel/usbipd-win).
$action = $env:OMNITUX_ACTION
$busid = "$env:OMNITUX_ROW_BUSID"

function Get-Usbipd {
  $c = Get-Command usbipd.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  $p = Join-Path $env:ProgramFiles 'usbipd-win\usbipd.exe'
  if (Test-Path -LiteralPath $p) { return $p }
  return $null
}
$u = Get-Usbipd
function Need { if (-not $u) { Write-Output 'Brak usbipd-win. Użyj akcji „Zainstaluj usbipd”.'; exit 1 } }
function Check-Busid { if ($busid -notmatch '^\d+-\d+(\.\d+)*$') { Write-Output 'Nieprawidłowy BUSID.'; exit 1 } }
function Ensure-Wsl {
  # usbipd podlacza urzadzenie do dzialajacej maszyny WSL 2, wiec na chwile ja budzimy.
  $running = @(wsl.exe --list --running --quiet 2>$null | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ })
  if ($running.Count -eq 0) {
    $d = "$env:OMNITUX_DISTRO"
    $args = @('--exec', 'sleep', '120'); if ($d) { $args = @('-d', $d) + $args }
    Start-Process wsl.exe -ArgumentList $args -WindowStyle Hidden
    Start-Sleep -Seconds 4
  }
}

switch ($action) {
  'list' {
    if (-not $u) { Write-Error 'Brak usbipd-win. Użyj akcji „Zainstaluj usbipd”.'; exit 1 }
    $rows = @()
    $json = & $u state 2>$null
    if ($LASTEXITCODE -eq 0 -and $json) {
      $st = ($json -join "`n") | ConvertFrom-Json
      foreach ($d in $st.Devices) {
        if (-not $d.BusId) { continue }
        $state = 'nieudostępnione'
        if ($d.PersistedGuid) { $state = 'udostępnione' }
        if ($d.ClientIPAddress) { $state = 'w WSL' }
        $vidpid = ''
        if ($d.InstanceId -match 'VID_([0-9A-F]{4})&PID_([0-9A-F]{4})') { $vidpid = ($Matches[1] + ':' + $Matches[2]).ToLower() }
        $rows += [ordered]@{ busid = $d.BusId; vidpid = $vidpid; device = $d.Description; state = $state }
      }
    } else {
      foreach ($l in (& $u list)) {
        if ($l -match '^(\d+-\d+)\s+([0-9a-fA-F]{4}:[0-9a-fA-F]{4})\s+(.+?)\s{2,}(\S.*)$') {
          $s = $Matches[4].Trim()
          $state = 'nieudostępnione'
          if ($s -like 'Shared*') { $state = 'udostępnione' }
          if ($s -like 'Attached*') { $state = 'w WSL' }
          $rows += [ordered]@{ busid = $Matches[1]; vidpid = $Matches[2]; device = $Matches[3]; state = $state }
        }
      }
    }
    ConvertTo-Json -InputObject @($rows) -Compress -Depth 3
  }
  'summary' {
    if (-not $u) { Write-Output 'brak usbipd'; exit 0 }
    $n = 0
    try { $st = ((& $u state) -join "`n") | ConvertFrom-Json; $n = @($st.Devices | Where-Object { $_.ClientIPAddress }).Count } catch { }
    Write-Output "$n w WSL"
  }
  'install' {
    $w = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $w) { Write-Output 'Brak winget. Pobierz instalator z https://github.com/dorssel/usbipd-win/releases'; Start-Process 'https://github.com/dorssel/usbipd-win/releases/latest'; exit 1 }
    winget install --id dorssel.usbipd-win --exact --silent --accept-package-agreements --accept-source-agreements
    Write-Output 'Gotowe. Jeśli lista jest pusta, uruchom ponownie OMNITUX.'
  }
  'attach' {
    Need; Check-Busid
    & $u bind --busid $busid 2>&1
    Ensure-Wsl
    & $u attach --wsl --busid $busid 2>&1
    if ($LASTEXITCODE -eq 0) { Write-Output "Podłączono $($env:OMNITUX_ROW_DEVICE) do WSL. W Linuksie sprawdź: lsusb" }
  }
  'auto' {
    Need; Check-Busid
    & $u bind --busid $busid 2>&1
    Ensure-Wsl
    Write-Output 'Automatyczne podłączanie działa, dopóki to okno jest otwarte (także po odłączeniu i ponownym włożeniu urządzenia).'
    & $u attach --wsl --busid $busid --auto-attach
  }
  'detach' { Need; Check-Busid; & $u detach --busid $busid 2>&1; Write-Output 'Odłączono od WSL. Urządzenie wraca do Windows.' }
  'unbind' { Need; Check-Busid; & $u unbind --busid $busid 2>&1; Write-Output 'Urządzenie nie jest już udostępniane.' }
  'detach-all' { Need; & $u detach --all 2>&1; Write-Output 'Odłączono wszystkie urządzenia.' }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
