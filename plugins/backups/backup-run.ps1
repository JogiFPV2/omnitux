# Kopie zapasowe WSL wykonywane przez Harmonogram zadan Windows (takze gdy OMNITUX jest zamkniety).
# Ten plik jest kopiowany do %LOCALAPPDATA%\OMNITUX\backup i uruchamiany przez zadanie "OMNITUX WSL backup".
$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg = Get-Content -LiteralPath (Join-Path $here 'config.json') -Raw | ConvertFrom-Json
$logFile = Join-Path $here 'backup.log'
function Log([string]$m) { $l = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $m"; Add-Content -LiteralPath $logFile -Value $l -Encoding UTF8; Write-Output $l }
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

$all = @()
if (Test-Path $LxssRoot) { $all = @(Get-ChildItem $LxssRoot | ForEach-Object { (Get-ItemProperty $_.PSPath).DistributionName } | Where-Object { $_ }) }
$want = @("$($cfg.distros)" -split '[,; ]+' | Where-Object { $_ })
$skip = @("$($cfg.skip)" -split '[,; ]+' | Where-Object { $_ })
$targets = $all
if ($want.Count -gt 0 -and $want[0] -ne '*') { $targets = @($all | Where-Object { $want -contains $_ }) }
$targets = @($targets | Where-Object { $skip -notcontains $_ })
$ext = '.tar'; if ($cfg.format -eq 'vhdx') { $ext = '.vhdx' }
$keep = [int]$cfg.keep
Log "Start kopii: $($targets -join ', ')"
$fail = 0
foreach ($d in $targets) {
  $dir = Join-Path $cfg.dir $d
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir ("$d`_$(Get-Date -Format 'yyyyMMdd-HHmmss')$ext")
  $k = Get-DistroKey $d
  if (Export-Distro $d $file) {
    Write-Meta $file ([ordered]@{ distro = $d; defaultUid = $k.DefaultUid; created = (Get-Date).ToString('s') })
    Log ("OK  {0}  {1}" -f $d, (Format-Size (Get-Item -LiteralPath $file).Length))
    if ($keep -gt 0) {
      Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Extension -eq '.tar' -or $_.Extension -eq '.vhdx' } | Sort-Object LastWriteTime -Descending | Select-Object -Skip $keep | ForEach-Object {
        Remove-Item -LiteralPath $_.FullName, "$($_.FullName).json" -ErrorAction SilentlyContinue
        Log "    usunięto starą kopię $($_.Name)"
      }
    }
  } else { $fail++; Log "BŁĄD  $d"; Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue }
}
Log "Koniec. Błędów: $fail"
if ($fail -gt 0) { exit 1 }
