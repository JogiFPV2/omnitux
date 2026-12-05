# Porty WSL: lista nasluchujacych portow i udostepnianie ich w sieci LAN (netsh portproxy + zapora).
$action = $env:OMNITUX_ACTION
$distro = $env:OMNITUX_DISTRO
$listen = "$env:OMNITUX_SET_LISTENADDRESS".Trim()
if (-not $listen) { $listen = '0.0.0.0' }
$stateDir = Join-Path $env:LOCALAPPDATA 'OMNITUX'
$statePath = Join-Path $stateDir 'ports.json'

function Read-State {
  if (Test-Path -LiteralPath $statePath) {
    try { return @(Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json) } catch { }
  }
  return @()
}
function Write-State($items) {
  New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
  ConvertTo-Json -InputObject @($items) -Depth 3 | Set-Content -LiteralPath $statePath -Encoding UTF8
}
function Get-Proxies {
  $out = @()
  foreach ($l in (netsh interface portproxy show v4tov4)) {
    if ($l -match '^\s*(\S+)\s+(\d+)\s+(\S+)\s+(\d+)\s*$') {
      $out += [pscustomobject]@{ ListenAddress = $Matches[1]; ListenPort = [int]$Matches[2]; ConnectAddress = $Matches[3]; ConnectPort = [int]$Matches[4] }
    }
  }
  return $out
}
function Get-WslIp([string]$name) {
  $ip = (wsl.exe -d $name --exec hostname -I 2>$null | Select-Object -First 1)
  if ($ip) { $ip = ($ip.Trim() -split '\s+')[0] }
  return $ip
}
function Test-Mirrored {
  $cfg = Join-Path $env:USERPROFILE '.wslconfig'
  return (Test-Path -LiteralPath $cfg) -and ((Get-Content -LiteralPath $cfg -Raw) -match '(?im)^\s*networkingMode\s*=\s*mirrored')
}
function Add-Forward([int]$winPort, [int]$linuxPort, [string]$name) {
  $mirrored = Test-Mirrored
  if (-not $mirrored) {
    $ip = Get-WslIp $name
    if (-not $ip) { Write-Output "Nie znam adresu IP dystrybucji $name. Czy działa?"; exit 1 }
    netsh interface portproxy delete v4tov4 listenport=$winPort listenaddress=$listen 2>$null | Out-Null
    netsh interface portproxy add v4tov4 listenport=$winPort listenaddress=$listen connectport=$linuxPort connectaddress=$ip
    if ($LASTEXITCODE -ne 0) { Write-Output 'netsh nie dodał przekierowania (potrzebne uprawnienia administratora).'; exit 1 }
    Write-Output "Przekierowanie: ${listen}:$winPort -> ${ip}:$linuxPort ($name)"
  } else {
    Write-Output 'Tryb sieci mirrored: port jest już widoczny w LAN, dodaję tylko regułę zapory.'
  }
  if ("$env:OMNITUX_SET_FIREWALL" -ne 'false') {
    $rule = "OMNITUX WSL TCP $winPort"
    Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
    $fwProfile = 'Private'
    if ("$env:OMNITUX_SET_FIREWALLPROFILE" -eq 'Any') { $fwProfile = 'Any' }
    New-NetFirewallRule -DisplayName $rule -Direction Inbound -Protocol TCP -LocalPort $winPort -Action Allow -Profile $fwProfile | Out-Null
    Write-Output "Zapora: otwarto port $winPort (profil: $fwProfile)"
  }
  $items = @(Read-State | Where-Object { $_.winPort -ne $winPort })
  $items += [pscustomobject]@{ winPort = $winPort; linuxPort = $linuxPort; distro = $name }
  Write-State $items
  $lan = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.PrefixOrigin -in @('Dhcp', 'Manual') -and $_.IPAddress -notlike '169.*' } | Select-Object -First 1).IPAddress
  if ($lan) { Write-Output "Z innych urządzeń w sieci: http://${lan}:$winPort" }
}
function Remove-Forward([int]$winPort) {
  netsh interface portproxy delete v4tov4 listenport=$winPort listenaddress=$listen 2>$null | Out-Null
  Remove-NetFirewallRule -DisplayName "OMNITUX WSL TCP $winPort" -ErrorAction SilentlyContinue
  Write-State @(Read-State | Where-Object { $_.winPort -ne $winPort })
  Write-Output "Wyłączono udostępnianie portu $winPort"
}

switch ($action) {
  'list' {
    if (-not $distro) { Write-Error 'Brak dystrybucji'; exit 1 }
    $proxies = @(Get-Proxies)
    $byPort = [ordered]@{}
    foreach ($l in (wsl.exe -d $distro -u root --exec ss -ltnpH 2>$null)) {
      $f = ($l.Trim() -split '\s+')
      if ($f.Count -lt 5) { continue }
      $local = $f[3]
      $i = $local.LastIndexOf(':')
      if ($i -lt 0) { continue }
      $port = $local.Substring($i + 1)
      $addr = $local.Substring(0, $i).Trim('[', ']') -replace '%.*$', ''
      if ("$env:OMNITUX_SET_HIDELOOPBACK" -eq 'true' -and ($addr -like '127.*' -or $addr -eq '::1')) { continue }
      $proc = ''
      if ($l -match 'users:\(\("([^"]+)"') { $proc = $Matches[1] }
      if ($byPort.Contains($port)) {
        $r = $byPort[$port]
        if ($r.address -notmatch [regex]::Escape($addr)) { $r.address = $r.address + ', ' + $addr }
      } else {
        $p = $proxies | Where-Object { $_.ConnectPort -eq [int]$port } | Select-Object -First 1
        $lan = ''
        if ($p) { $lan = 'tak (' + $p.ListenPort + ')' }
        $byPort[$port] = [ordered]@{ port = $port; address = $addr; process = $proc; lan = $lan }
      }
    }
    $rows = @($byPort.Values | Sort-Object { [int]$_.port })
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'share' { Add-Forward ([int]$env:OMNITUX_ROW_PORT) ([int]$env:OMNITUX_ROW_PORT) $distro }
  'unshare' {
    $p = Get-Proxies | Where-Object { $_.ConnectPort -eq [int]$env:OMNITUX_ROW_PORT } | Select-Object -First 1
    $w = [int]$env:OMNITUX_ROW_PORT
    if ($p) { $w = $p.ListenPort }
    Remove-Forward $w
  }
  'open' { Start-Process ("http://localhost:" + [int]$env:OMNITUX_ROW_PORT) }
  'manual' {
    $v = "$env:OMNITUX_INPUT".Trim()
    if ($v -match '^(\d+)$') { Add-Forward ([int]$Matches[1]) ([int]$Matches[1]) $distro }
    elseif ($v -match '^(\d+)\s*:\s*(\d+)$') { Add-Forward ([int]$Matches[1]) ([int]$Matches[2]) $distro }
    else { Write-Output 'Wpisz port (np. 3000) albo port_windows:port_linux (np. 8080:80).'; exit 1 }
  }
  'refresh' {
    # Po restarcie WSL zmienia sie adres IP. Odswiezamy wszystkie przekierowania dodane przez OMNITUX.
    $items = @(Read-State)
    if ($items.Count -eq 0) { Write-Output 'Brak przekierowań dodanych przez OMNITUX.' }
    foreach ($it in $items) { Add-Forward ([int]$it.winPort) ([int]$it.linuxPort) $it.distro }
  }
  'show' {
    Write-Output 'Przekierowania portów w Windows (netsh portproxy):'
    netsh interface portproxy show v4tov4
    if (Test-Mirrored) { Write-Output 'Tryb sieci WSL: mirrored' } else { Write-Output 'Tryb sieci WSL: NAT (domyślny)' }
  }
  'remove-all' {
    foreach ($it in @(Read-State)) { Remove-Forward ([int]$it.winPort) }
    Write-Output 'Usunięto wszystkie przekierowania OMNITUX.'
  }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
