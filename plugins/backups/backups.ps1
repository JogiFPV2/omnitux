# Kopie zapasowe WSL: harmonogram, lista kopii, przywracanie.
$action = $env:OMNITUX_ACTION
# ---------- wspolne: rejestr WSL, eksport, import ----------
$LxssRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
function Expand-PathVars([string]$p) { [Environment]::ExpandEnvironmentVariables($p.Replace('~', $env:USERPROFILE)) }
function Get-DistroKey([string]$name) {
  if (-not (Test-Path $LxssRoot)) { return $null }
  foreach ($k in Get-ChildItem $LxssRoot) {
    $p = Get-ItemProperty $k.PSPath
    if ($p.DistributionName -eq $name) { return [pscustomobject]@{ Path = $k.PSPath; BasePath = ($p.BasePath -replace '^\\\\\?\\', ''); DefaultUid = $p.DefaultUid; Version = $p.Version } }
  }
  return $null
}
function Format-Size([double]$b) { if ($b -ge 1GB) { '{0:N2} GB' -f ($b / 1GB) } else { '{0:N0} MB' -f ($b / 1MB) } }
function Safe-Label([string]$s) { ($s -replace '[^A-Za-z0-9_-]', '-').Trim('-') }
function Test-DistroName([string]$s) { return $s -match '^[A-Za-z0-9._-]+$' }
function Export-Distro([string]$name, [string]$file) {
  if ($file.EndsWith('.vhdx')) {
    wsl.exe --export $name $file --format vhd
    if ($LASTEXITCODE -ne 0) { wsl.exe --export $name $file --vhd }
  } else { wsl.exe --export $name $file }
  return ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $file))
}
function Import-Distro([string]$name, [string]$dir, [string]$file, $uid) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  if ($file.EndsWith('.vhdx')) { wsl.exe --import $name $dir $file --vhd } else { wsl.exe --import $name $dir $file --version 2 }
  if ($LASTEXITCODE -ne 0) { return $false }
  if ($uid -ne $null) {
    $k = Get-DistroKey $name
    if ($k) { Set-ItemProperty -Path $k.Path -Name DefaultUid -Value ([int]$uid) -Type DWord }
  }
  return $true
}
function Read-Meta([string]$file) { $m = "$file.json"; if (Test-Path -LiteralPath $m) { try { return Get-Content -LiteralPath $m -Raw | ConvertFrom-Json } catch { } }; return $null }
function Write-Meta([string]$file, $obj) { ConvertTo-Json -InputObject $obj -Depth 3 | Set-Content -LiteralPath "$file.json" -Encoding UTF8 }
# ---------- koniec wspolnych ----------

$TaskName = 'OMNITUX WSL backup'
$work = Join-Path $env:LOCALAPPDATA 'OMNITUX\backup'
$dir = Expand-PathVars "$env:OMNITUX_SET_DIR"
if (-not "$env:OMNITUX_SET_DIR") { $dir = Join-Path $env:USERPROFILE 'WSL-kopie' }

function Write-Worker {
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  Copy-Item -LiteralPath (Join-Path $env:OMNITUX_PLUGIN_DIR 'backup-run.ps1') -Destination (Join-Path $work 'backup-run.ps1') -Force
  $cfg = [ordered]@{
    dir = $dir; distros = "$env:OMNITUX_SET_DISTROS"; skip = "$env:OMNITUX_SET_SKIP"
    keep = [int]"0$env:OMNITUX_SET_KEEP"; format = "$env:OMNITUX_SET_FORMAT"
  }
  ConvertTo-Json -InputObject $cfg | Set-Content -LiteralPath (Join-Path $work 'config.json') -Encoding UTF8
  return (Join-Path $work 'backup-run.ps1')
}

switch ($action) {
  'list' {
    $rows = @()
    if (Test-Path -LiteralPath $dir) {
      $rows = @(Get-ChildItem -LiteralPath $dir -Recurse -File | Where-Object { $_.Extension -eq '.tar' -or $_.Extension -eq '.vhdx' } | Sort-Object LastWriteTime -Descending | ForEach-Object {
        [ordered]@{ distro = $_.Directory.Name; date = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm'); size = (Format-Size $_.Length); file = $_.Name; path = $_.FullName }
      })
    }
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'schedule' {
    $worker = Write-Worker
    $t = "$env:OMNITUX_SET_TIME"; if ($t -notmatch '^\d{1,2}:\d{2}$') { $t = '02:00' }
    $at = [datetime]::ParseExact($t.PadLeft(5, '0'), 'HH:mm', $null)
    switch ("$env:OMNITUX_SET_SCHEDULE") {
      'weekly' { $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At $at }
      'logon' { $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME" }
      default { $trigger = New-ScheduledTaskTrigger -Daily -At $at }
    }
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$worker`""
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 8)
    $pr = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $act -Trigger $trigger -Settings $set -Principal $pr -Force | Out-Null
    $info = Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo
    Write-Output "Harmonogram zapisany. Następna kopia: $($info.NextRunTime)"
    Write-Output "Kopie trafiają do: $dir"
    Write-Output 'Komputer musi być włączony, a Ty zalogowany (WSL działa tylko w sesji użytkownika).'
  }
  'unschedule' {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Output 'Harmonogram usunięty. Istniejące kopie zostają.'
  }
  'status' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) { Write-Output 'Harmonogram nie jest ustawiony.' }
    else {
      $i = $task | Get-ScheduledTaskInfo
      Write-Output "Stan: $($task.State)"
      Write-Output "Ostatnia kopia: $($i.LastRunTime) (kod $($i.LastTaskResult))"
      Write-Output "Następna kopia: $($i.NextRunTime)"
    }
    $log = Join-Path $work 'backup.log'
    if (Test-Path -LiteralPath $log) { Write-Output ''; Write-Output 'Ostatnie wpisy dziennika:'; Get-Content -LiteralPath $log -Tail 15 }
  }
  'run-now' {
    $worker = Write-Worker
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $worker
  }
  'restore-new' {
    $new = "$env:OMNITUX_INPUT".Trim()
    if (-not (Test-DistroName $new)) { Write-Output 'Nazwa: litery, cyfry, „.”, „-”, „_”.'; exit 1 }
    if (Get-DistroKey $new) { Write-Output "Dystrybucja $new już istnieje. Podaj inną nazwę."; exit 1 }
    $base = Expand-PathVars "$env:OMNITUX_SET_DISTRODIR"
    if (-not "$env:OMNITUX_SET_DISTRODIR") { $base = Join-Path $env:LOCALAPPDATA 'OMNITUX\distros' }
    $m = Read-Meta $env:OMNITUX_ROW_PATH
    $uid = $null; if ($m) { $uid = $m.defaultUid }
    Write-Output "Przywracam kopię jako $new…"
    if (Import-Distro $new (Join-Path $base $new) $env:OMNITUX_ROW_PATH $uid) { Write-Output "Gotowe: $new." } else { Write-Output 'Import nie powiódł się.'; exit 1 }
  }
  'delete' {
    Remove-Item -LiteralPath $env:OMNITUX_ROW_PATH, "$($env:OMNITUX_ROW_PATH).json" -ErrorAction SilentlyContinue
    Write-Output "Usunięto $($env:OMNITUX_ROW_FILE)"
  }
  'reveal' { Start-Process explorer.exe -ArgumentList "/select,`"$env:OMNITUX_ROW_PATH`"" }
  'folder' { New-Item -ItemType Directory -Force -Path $dir | Out-Null; Start-Process explorer.exe -ArgumentList "`"$dir`"" }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
