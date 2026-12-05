# Szablony dystrybucji: gotowe, skonfigurowane systemy do tworzenia nowych dystrybucji.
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
if (-not "$env:OMNITUX_SET_DIR") { $dir = Join-Path $env:USERPROFILE 'WSL-szablony' }

switch ($action) {
  'list' {
    $rows = @()
    if (Test-Path -LiteralPath $dir) {
      $rows = @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Extension -eq '.tar' -or $_.Extension -eq '.vhdx' } | Sort-Object Name | ForEach-Object {
        $m = Read-Meta $_.FullName
        $src = ''; $desc = ''
        if ($m) { $src = $m.source; $desc = $m.description }
        [ordered]@{ name = $_.BaseName; source = $src; description = $desc; size = (Format-Size $_.Length); date = $_.LastWriteTime.ToString('yyyy-MM-dd'); path = $_.FullName }
      })
    }
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'save' {
    if (-not (Test-DistroName $distro)) { Write-Output 'Wybierz dystrybucję u góry.'; exit 1 }
    $raw = "$env:OMNITUX_INPUT".Trim()
    $name = Safe-Label ($raw -split '\s*:\s*', 2)[0]
    $desc = ''; if ($raw -match ':') { $desc = ($raw -split '\s*:\s*', 2)[1] }
    if (-not $name) { Write-Output 'Podaj nazwę szablonu.'; exit 1 }
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $ext = '.tar'; if ("$env:OMNITUX_SET_FORMAT" -eq 'vhdx') { $ext = '.vhdx' }
    $file = Join-Path $dir ($name + $ext)
    if (Test-Path -LiteralPath $file) { Write-Output "Szablon $name już istnieje."; exit 1 }
    if ("$env:OMNITUX_SET_CLEAN" -ne 'false') {
      Write-Output 'Sprzątam przed zapisem (cache pakietów, historia, logi)…'
      wsl.exe -d $distro -u root --exec sh -c 'apt-get clean 2>/dev/null; pacman -Scc --noconfirm >/dev/null 2>&1; rm -rf /tmp/* /var/tmp/* 2>/dev/null; journalctl --vacuum-time=1s >/dev/null 2>&1; true'
    }
    $k = Get-DistroKey $distro
    Write-Output "Zapisuję $distro jako szablon $name…"
    if (-not (Export-Distro $distro $file)) { Write-Output 'Eksport nie powiódł się.'; exit 1 }
    Write-Meta $file ([ordered]@{ source = $distro; description = $desc; defaultUid = $k.DefaultUid; created = (Get-Date).ToString('s') })
    Write-Output ("Gotowe: {0}" -f (Format-Size (Get-Item -LiteralPath $file).Length))
  }
  'create' {
    $new = "$env:OMNITUX_INPUT".Trim()
    if (-not (Test-DistroName $new)) { Write-Output 'Nazwa: litery, cyfry, „.”, „-”, „_”.'; exit 1 }
    if (Get-DistroKey $new) { Write-Output "Dystrybucja $new już istnieje."; exit 1 }
    $base = Expand-PathVars "$env:OMNITUX_SET_DISTRODIR"
    if (-not "$env:OMNITUX_SET_DISTRODIR") { $base = Join-Path $env:LOCALAPPDATA 'OMNITUX\distros' }
    $m = Read-Meta $env:OMNITUX_ROW_PATH
    $uid = $null; if ($m) { $uid = $m.defaultUid }
    Write-Output "Tworzę $new z szablonu $($env:OMNITUX_ROW_NAME)…"
    if (-not (Import-Distro $new (Join-Path $base $new) $env:OMNITUX_ROW_PATH $uid)) { Write-Output 'Import nie powiódł się.'; exit 1 }
    if ("$env:OMNITUX_SET_SETHOSTNAME" -ne 'false') {
      wsl.exe -d $new -u root --exec sh -c "printf '\n[network]\nhostname = $new\n' >> /etc/wsl.conf"
      wsl.exe --terminate $new | Out-Null
    }
    Write-Output "Utworzono $new. Znajdziesz ją na liście dystrybucji."
  }
  'delete' {
    Remove-Item -LiteralPath $env:OMNITUX_ROW_PATH, "$($env:OMNITUX_ROW_PATH).json" -ErrorAction SilentlyContinue
    Write-Output "Usunięto szablon $($env:OMNITUX_ROW_NAME)"
  }
  'reveal' { Start-Process explorer.exe -ArgumentList "/select,`"$env:OMNITUX_ROW_PATH`"" }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
