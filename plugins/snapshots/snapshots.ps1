# Snapshoty dystrybucji WSL: zapis stanu do pliku i powrot do niego.
$action = $env:OMNITUX_ACTION
$distro = $env:OMNITUX_DISTRO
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

$dir = Expand-PathVars ("$env:OMNITUX_SET_DIR")
if (-not "$env:OMNITUX_SET_DIR") { $dir = Join-Path $env:USERPROFILE 'WSL-snapshoty' }
$ext = '.tar'
if ("$env:OMNITUX_SET_FORMAT" -eq 'vhdx') { $ext = '.vhdx' }
if (-not (Test-DistroName $distro)) { Write-Output 'Brak dystrybucji.'; exit 1 }

function Get-Snapshots {
  if (-not (Test-Path -LiteralPath $dir)) { return @() }
  @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -like "$distro`__*" -and ($_.Extension -eq '.tar' -or $_.Extension -eq '.vhdx') } | Sort-Object LastWriteTime -Descending)
}

switch ($action) {
  'list' {
    $rows = @(Get-Snapshots | ForEach-Object {
      $parts = $_.BaseName -split '__'
      $label = ''; if ($parts.Count -ge 3) { $label = $parts[2] }
      [ordered]@{ file = $_.Name; date = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm'); label = $label; size = (Format-Size $_.Length); format = $_.Extension.TrimStart('.'); path = $_.FullName }
    })
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'create' {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $label = Safe-Label "$env:OMNITUX_INPUT"
    $name = "$distro`__$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    if ($label) { $name = "$name`__$label" }
    $file = Join-Path $dir ($name + $ext)
    $k = Get-DistroKey $distro
    Write-Output "Zapisuję $distro do $file (to może potrwać kilka minut)…"
    if (-not (Export-Distro $distro $file)) { Write-Output 'Eksport nie powiódł się.'; exit 1 }
    Write-Meta $file ([ordered]@{ distro = $distro; defaultUid = $k.DefaultUid; created = (Get-Date).ToString('s'); label = "$env:OMNITUX_INPUT" })
    Write-Output ("Gotowe: {0}" -f (Format-Size (Get-Item -LiteralPath $file).Length))
    $keep = [int]"0$env:OMNITUX_SET_KEEP"
    if ($keep -gt 0) {
      Get-Snapshots | Select-Object -Skip $keep | ForEach-Object {
        Remove-Item -LiteralPath $_.FullName, "$($_.FullName).json" -ErrorAction SilentlyContinue
        Write-Output "Usunięto stary snapshot $($_.Name)"
      }
    }
  }
  'restore' {
    $file = $env:OMNITUX_ROW_PATH
    if (-not (Test-Path -LiteralPath $file)) { Write-Output 'Nie ma pliku snapshotu.'; exit 1 }
    $k = Get-DistroKey $distro
    if (-not $k) { Write-Output "Nie znalazłem $distro w rejestrze."; exit 1 }
    $meta = Read-Meta $file
    $uid = $k.DefaultUid; if ($meta -and $meta.defaultUid -ne $null) { $uid = $meta.defaultUid }
    # Bezpiecznie: najpierw import pod tymczasowa nazwa, dopiero potem usuniecie starej wersji.
    $tmp = "$distro-przywracanie"
    $newDir = "$($k.BasePath)-$(Get-Date -Format 'yyyyMMddHHmmss')"
    Write-Output "Importuję snapshot jako $tmp…"
    if (-not (Import-Distro $tmp $newDir $file $uid)) { Write-Output 'Import nie powiódł się. Obecna dystrybucja nie została zmieniona.'; exit 1 }
    Write-Output "Usuwam obecną wersję $distro…"
    wsl.exe --terminate $distro | Out-Null
    wsl.exe --unregister $distro
    if ($LASTEXITCODE -ne 0) { Write-Output "Nie udało się usunąć starej wersji. Przywrócona kopia jest jako $tmp."; exit 1 }
    wsl.exe --shutdown
    $nk = Get-DistroKey $tmp
    Set-ItemProperty -Path $nk.Path -Name DistributionName -Value $distro
    Write-Output "Przywrócono $distro ze snapshotu $(Split-Path $file -Leaf)."
    Write-Output "Pliki dystrybucji są teraz w $newDir. Stary folder $($k.BasePath) jest pusty i można go usunąć."
  }
  'new-from' {
    $new = "$env:OMNITUX_INPUT".Trim()
    if (-not (Test-DistroName $new)) { Write-Output 'Nazwa: litery, cyfry, „.”, „-”, „_”.'; exit 1 }
    if (Get-DistroKey $new) { Write-Output "Dystrybucja $new już istnieje."; exit 1 }
    $base = Expand-PathVars "$env:OMNITUX_SET_DISTRODIR"
    if (-not "$env:OMNITUX_SET_DISTRODIR") { $base = Join-Path $env:LOCALAPPDATA 'OMNITUX\distros' }
    $meta = Read-Meta $env:OMNITUX_ROW_PATH
    $uid = $null; if ($meta) { $uid = $meta.defaultUid }
    if (Import-Distro $new (Join-Path $base $new) $env:OMNITUX_ROW_PATH $uid) { Write-Output "Utworzono $new w $(Join-Path $base $new)." } else { Write-Output 'Import nie powiódł się.'; exit 1 }
  }
  'delete' {
    Remove-Item -LiteralPath $env:OMNITUX_ROW_PATH, "$($env:OMNITUX_ROW_PATH).json" -ErrorAction SilentlyContinue
    Write-Output "Usunięto $($env:OMNITUX_ROW_FILE)"
  }
  'reveal' { Start-Process explorer.exe -ArgumentList "/select,`"$env:OMNITUX_ROW_PATH`"" }
  'folder' { New-Item -ItemType Directory -Force -Path $dir | Out-Null; Start-Process explorer.exe -ArgumentList "`"$dir`"" }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
