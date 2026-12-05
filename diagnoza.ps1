# Diagnoza: czemu OMNITUX sie nie uruchamia. Wynik trafia do diagnoza.txt w tym folderze.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$out = Join-Path $PSScriptRoot 'diagnoza.txt'
function W($t) { Add-Content -Path $out -Value $t -Encoding UTF8 }
Set-Content -Path $out -Value "Diagnoza $(Get-Date -Format s)" -Encoding UTF8
W "Windows: $([Environment]::OSVersion.VersionString)  $((Get-CimInstance Win32_OperatingSystem).Caption)"
W "Admin: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"

$log = Join-Path $env:APPDATA 'OMNITUX\omnitux.log'
W "`n=== omnitux.log ($log) ==="
if (Test-Path $log) { W (Get-Content $log -Tail 80 | Out-String) } else { W 'BRAK PLIKU' }

$exe = Get-ChildItem dist -Recurse -Filter OMNITUX.exe -ErrorAction SilentlyContinue | Where-Object { $_.DirectoryName -like '*win-unpacked*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
W "`n=== exe: $($exe.FullName) ==="

function Test-Run($file, $argList, $label) {
  W "`n=== $label ==="
  if (-not (Test-Path $file)) { W "brak $file"; return }
  $so = [IO.Path]::GetTempFileName(); $se = [IO.Path]::GetTempFileName()
  $env:ELECTRON_ENABLE_LOGGING = '1'
  $p = Start-Process -FilePath $file -ArgumentList $argList -RedirectStandardOutput $so -RedirectStandardError $se -PassThru
  Start-Sleep -Seconds 12
  if ($p.HasExited) { W "PROCES ZAKONCZONY, kod: $($p.ExitCode)" } else { W 'PROCES DZIALA (ok)'; Stop-Process -Id $p.Id -Force; Get-Process OMNITUX,electron -ErrorAction SilentlyContinue | Stop-Process -Force }
  W '--- stdout ---'; W (Get-Content $so -Raw)
  W '--- stderr ---'; W (Get-Content $se -Raw)
}

if ($exe) {
  Test-Run $exe.FullName @('--enable-logging') 'Start exe'
  Test-Run $exe.FullName @('--enable-logging', '--no-gpu', '--disable-gpu') 'Start exe bez GPU'
}
Test-Run (Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe') @('--enable-logging', '.') 'Start przez electron.exe z folderu projektu'

W "`n=== Dziennik zdarzen (ostatnie 2 h) ==="
Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddHours(-2) } -ErrorAction SilentlyContinue |
  Where-Object { $_.Message -match 'OMNITUX|electron' } | Select-Object -First 8 |
  ForEach-Object { W "$($_.TimeCreated) [$($_.Id)] $($_.ProviderName)`n$($_.Message)`n" }

W "`nKONIEC"
