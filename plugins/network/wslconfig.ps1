# Tryb sieci WSL w %USERPROFILE%\.wslconfig.
$action = $env:OMNITUX_ACTION
$cfgPath = Join-Path $env:USERPROFILE '.wslconfig'
function Set-IniValue($lines, [string]$section, [string]$key, [string]$value) {
  $start = -1; $end = $lines.Count
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $t = $lines[$i].Trim()
    if ($t -match '^\[(.+)\]$') { if ($start -ge 0) { $end = $i; break }; if ($Matches[1].Trim() -ieq $section) { $start = $i } }
  }
  if ($start -lt 0) {
    if ($value -eq '') { return }
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1].Trim() -ne '') { $lines.Add('') }
    $lines.Add("[$section]"); $lines.Add("$key=$value"); return
  }
  $re = '^\s*' + [regex]::Escape($key) + '\s*='
  for ($i = $start + 1; $i -lt $end; $i++) {
    if ($lines[$i] -match $re) { if ($value -eq '') { $lines.RemoveAt($i) } else { $lines[$i] = "$key=$value" }; return }
  }
  if ($value -eq '') { return }
  $pos = $end
  while ($pos -gt $start + 1 -and $lines[$pos - 1].Trim() -eq '') { $pos-- }
  $lines.Insert($pos, "$key=$value")
}
$lines = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $cfgPath) {
  Copy-Item -LiteralPath $cfgPath "$cfgPath.omnitux-backup" -Force
  foreach ($l in [IO.File]::ReadAllLines($cfgPath)) { $lines.Add($l) }
}
$b = { param($v) if ($v -eq 'false') { 'false' } else { 'true' } }
switch ($action) {
  'mirrored' {
    $build = [Environment]::OSVersion.Version.Build
    if ($build -lt 22621) { Write-Output "Tryb mirrored wymaga Windows 11 22H2 lub nowszego (masz build $build)."; exit 1 }
    Set-IniValue $lines 'wsl2' 'networkingMode' 'mirrored'
    Set-IniValue $lines 'wsl2' 'dnsTunneling' (& $b "$env:OMNITUX_SET_DNSTUNNELING")
    Set-IniValue $lines 'wsl2' 'autoProxy' (& $b "$env:OMNITUX_SET_AUTOPROXY")
    Set-IniValue $lines 'wsl2' 'firewall' 'true'
    Set-IniValue $lines 'experimental' 'hostAddressLoopback' 'true'
  }
  'nat' {
    Set-IniValue $lines 'wsl2' 'networkingMode' ''
    Set-IniValue $lines 'experimental' 'hostAddressLoopback' ''
  }
  'show' {
    if (Test-Path -LiteralPath $cfgPath) { Get-Content -LiteralPath $cfgPath } else { Write-Output 'Brak .wslconfig (ustawienia domyślne: NAT).' }
    exit 0
  }
  'shutdown' { wsl.exe --shutdown; Write-Output 'WSL zatrzymany. Nowe ustawienia działają od następnego uruchomienia.'; exit 0 }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
[IO.File]::WriteAllLines($cfgPath, $lines, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Zapisano $cfgPath :"
$lines | ForEach-Object { Write-Output "  $_" }
Write-Output ''
Write-Output 'Działa po ponownym uruchomieniu WSL (przycisk „Uruchom ponownie WSL”).'
