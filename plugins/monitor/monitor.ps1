# Monitor zasobow WSL i limity w .wslconfig. Dziala w PowerShell 5.1 (Windows 10/11).
$action = $env:OMNITUX_ACTION
$cfgPath = Join-Path $env:USERPROFILE '.wslconfig'

function Format-Size([double]$bytes) {
  if ($bytes -ge 1GB) { return ('{0:N1} GB' -f ($bytes / 1GB)) }
  if ($bytes -ge 1MB) { return ('{0:N0} MB' -f ($bytes / 1MB)) }
  return ('{0:N0} KB' -f ($bytes / 1KB))
}

function Get-Distros {
  $root = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
  if (-not (Test-Path $root)) { return @() }
  Get-ChildItem $root | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath
    if (-not $p.DistributionName) { return }
    $vhdName = 'ext4.vhdx'
    if ($p.VhdFileName) { $vhdName = $p.VhdFileName }
    $vhd = $null
    if ($p.BasePath) { $vhd = Join-Path ($p.BasePath -replace '^\\\\\?\\', '') $vhdName }
    [pscustomobject]@{ Name = $p.DistributionName; Version = $p.Version; Vhd = $vhd }
  }
}

function Get-Running {
  # Z WSL_UTF8=1 wsl.exe pisze w UTF-8. Komunikat "brak dzialajacych" odfiltrowujemy przez porownanie z rejestrem.
  @(wsl.exe --list --running --quiet 2>$null | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ })
}

function Set-IniValue($lines, [string]$section, [string]$key, [string]$value) {
  $start = -1; $end = $lines.Count
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $t = $lines[$i].Trim()
    if ($t -match '^\[(.+)\]$') {
      if ($start -ge 0) { $end = $i; break }
      if ($Matches[1].Trim() -ieq $section) { $start = $i }
    }
  }
  if ($start -lt 0) {
    if ($value -eq '') { return }
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1].Trim() -ne '') { $lines.Add('') }
    $lines.Add("[$section]"); $lines.Add("$key=$value"); return
  }
  $re = '^\s*' + [regex]::Escape($key) + '\s*='
  for ($i = $start + 1; $i -lt $end; $i++) {
    if ($lines[$i] -match $re) {
      if ($value -eq '') { $lines.RemoveAt($i) } else { $lines[$i] = "$key=$value" }
      return
    }
  }
  if ($value -eq '') { return }
  $pos = $end
  while ($pos -gt $start + 1 -and $lines[$pos - 1].Trim() -eq '') { $pos-- }
  $lines.Insert($pos, "$key=$value")
}

switch ($action) {
  'list' {
    $distros = @(Get-Distros)
    $running = Get-Running
    $rows = New-Object System.Collections.Generic.List[object]

    # Wiersz maszyny wirtualnej WSL 2 (wspolna dla wszystkich dystrybucji WSL 2).
    $vm = Get-Process -Name vmmemWSL, vmmem -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum
    $ram = ''; $cpu = ''
    $first = $distros | Where-Object { $running -contains $_.Name -and $_.Version -eq 2 } | Select-Object -First 1
    if ($first) {
      $info = @(wsl.exe -d $first.Name --exec cat /proc/meminfo /proc/loadavg 2>$null)
      $total = 0; $avail = 0
      foreach ($l in $info) {
        if ($l -match '^MemTotal:\s+(\d+)') { $total = [double]$Matches[1] * 1KB }
        elseif ($l -match '^MemAvailable:\s+(\d+)') { $avail = [double]$Matches[1] * 1KB }
        elseif ($l -match '^([\d.]+) ([\d.]+) ([\d.]+) ') { $cpu = 'obciążenie ' + $Matches[1] }
      }
      $cores = (wsl.exe -d $first.Name --exec nproc 2>$null | Select-Object -First 1)
      if ($cores) { $cpu = "$cpu ($($cores.Trim()) rdzeni)" }
      if ($total -gt 0) { $ram = '{0} / {1} ({2:N0}%)' -f (Format-Size ($total - $avail)), (Format-Size $total), (100 * ($total - $avail) / $total) }
    }
    $vmState = 'zatrzymana'
    if ($vm.Count -gt 0) { $vmState = 'działa' }
    $win = ''
    if ($vm.Sum) { $win = Format-Size $vm.Sum }
    $rows.Add([ordered]@{ distro = ''; name = 'Maszyna WSL 2'; state = $vmState; cpu = $cpu; ram = $ram; win = $win; disk = '' })

    foreach ($d in $distros) {
      $size = ''
      if ($d.Vhd -and (Test-Path -LiteralPath $d.Vhd)) { $size = Format-Size (Get-Item -LiteralPath $d.Vhd).Length }
      $st = 'zatrzymana'
      if ($running -contains $d.Name) { $st = 'działa' }
      $rows.Add([ordered]@{ distro = $d.Name; name = $d.Name; state = $st; cpu = ''; ram = ''; win = ''; disk = $size })
    }
    ConvertTo-Json -InputObject @($rows) -Compress -Depth 3
  }

  'summary' {
    $vm = Get-Process -Name vmmemWSL, vmmem -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum
    if (-not $vm.Sum) { Write-Output 'WSL zatrzymany'; exit 0 }
    $n = @(Get-Running).Count
    Write-Output ('{0:N1} GB · {1} dział.' -f ($vm.Sum / 1GB), $n)
  }

  'apply-limits' {
    $mem = "$env:OMNITUX_SET_MEMORY".Trim()
    $swap = "$env:OMNITUX_SET_SWAP".Trim()
    foreach ($v in @($mem, $swap)) {
      if ($v -ne '' -and $v -notmatch '^\d+(\.\d+)?\s*(MB|GB|TB)$') { Write-Output "Zła wartość: '$v'. Użyj np. 8GB albo 512MB."; exit 1 }
    }
    $cpu = "$env:OMNITUX_SET_PROCESSORS".Trim()
    if ($cpu -eq '0') { $cpu = '' }
    if ($cpu -ne '' -and $cpu -notmatch '^\d+$') { Write-Output 'Liczba procesorów musi być liczbą.'; exit 1 }

    $lines = New-Object System.Collections.Generic.List[string]
    if (Test-Path -LiteralPath $cfgPath) {
      Copy-Item -LiteralPath $cfgPath "$cfgPath.omnitux-backup" -Force
      foreach ($l in [IO.File]::ReadAllLines($cfgPath)) { $lines.Add($l) }
    }
    Set-IniValue $lines 'wsl2' 'memory' ($mem -replace '\s', '')
    Set-IniValue $lines 'wsl2' 'processors' $cpu
    Set-IniValue $lines 'wsl2' 'swap' ($swap -replace '\s', '')
    $reclaim = "$env:OMNITUX_SET_AUTOMEMORYRECLAIM"
    if ($reclaim -and $reclaim -ne 'keep') { Set-IniValue $lines 'experimental' 'autoMemoryReclaim' $reclaim }
    $sparse = "$env:OMNITUX_SET_SPARSEVHD"
    if ($sparse -and $sparse -ne 'keep') { Set-IniValue $lines 'experimental' 'sparseVhd' $sparse }
    [IO.File]::WriteAllLines($cfgPath, $lines, (New-Object System.Text.UTF8Encoding($false)))
    Write-Output "Zapisano $cfgPath :"
    Write-Output ''
    $lines | ForEach-Object { Write-Output "  $_" }
    Write-Output ''
    Write-Output 'Zmiany działają po ponownym uruchomieniu WSL (akcja „Uruchom ponownie WSL”).'
  }

  'show-config' {
    if (Test-Path -LiteralPath $cfgPath) { Write-Output "$cfgPath :"; Get-Content -LiteralPath $cfgPath }
    else { Write-Output "Brak pliku $cfgPath. WSL używa ustawień domyślnych (połowa RAM, wszystkie rdzenie)." }
  }

  'shutdown' {
    wsl.exe --shutdown
    Write-Output 'WSL zatrzymany. Dystrybucje uruchomią się z nowymi ustawieniami przy następnym użyciu.'
  }

  'reclaim-all' {
    foreach ($n in (Get-Running)) {
      Write-Output ">>> $n"
      wsl.exe -d $n -u root --exec sysctl -w vm.drop_caches=3
    }
    Write-Output 'Pamięć podręczna zwolniona.'
  }

  'terminate' {
    $n = $env:OMNITUX_ROW_DISTRO
    if (-not $n) { Write-Output 'To działa tylko dla dystrybucji.'; exit 1 }
    wsl.exe --terminate $n
    Write-Output "Zatrzymano $n"
  }

  'reclaim' {
    $n = $env:OMNITUX_ROW_DISTRO
    if (-not $n) { Write-Output 'Wybierz dystrybucję.'; exit 1 }
    wsl.exe -d $n -u root --exec sysctl -w vm.drop_caches=3
    Write-Output 'Pamięć podręczna zwolniona.'
  }

  'top' {
    $n = $env:OMNITUX_ROW_DISTRO
    if (-not $n) { $n = (Get-Running | Select-Object -First 1) }
    if (-not $n) { Write-Output 'Żadna dystrybucja nie działa.'; exit 1 }
    wsl.exe -d $n --exec sh -c 'command -v htop >/dev/null && exec htop || exec top'
  }

  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
