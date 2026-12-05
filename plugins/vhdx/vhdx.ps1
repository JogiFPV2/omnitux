# Kompaktowanie dyskow VHDX dystrybucji WSL 2 (odzyskanie miejsca na dysku Windows).
$action = $env:OMNITUX_ACTION

function Format-Size([double]$b) { if ($b -ge 1GB) { '{0:N2} GB' -f ($b / 1GB) } else { '{0:N0} MB' -f ($b / 1MB) } }

function Get-Distros {
  $root = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
  if (-not (Test-Path $root)) { return @() }
  Get-ChildItem $root | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath
    if (-not $p.DistributionName -or $p.Version -ne 2 -or -not $p.BasePath) { return }
    $name = 'ext4.vhdx'
    if ($p.VhdFileName) { $name = $p.VhdFileName }
    $vhd = Join-Path ($p.BasePath -replace '^\\\\\?\\', '') $name
    if (Test-Path -LiteralPath $vhd) { [pscustomobject]@{ Name = $p.DistributionName; Vhd = $vhd } }
  }
}

function Get-Sparse([string]$path) {
  $out = fsutil sparse queryflag "$path" 2>$null
  if ($out -match 'NOT|NIE') { return 'nie' }
  if ($out) { return 'tak' }
  return ''
}

function Compact-One($d) {
  $before = (Get-Item -LiteralPath $d.Vhd).Length
  Write-Output ">>> $($d.Name): $(Format-Size $before)"
  if ("$env:OMNITUX_SET_FSTRIM" -ne 'false') {
    Write-Output 'fstrim (zaznaczenie wolnego miejsca w Linuksie)…'
    wsl.exe -d $d.Name -u root --exec fstrim -av
  }
  $method = "$env:OMNITUX_SET_METHOD"
  if (-not $method) { $method = 'auto' }
  $useOptimize = ($method -eq 'optimize') -or ($method -eq 'auto' -and (Get-Command Optimize-VHD -ErrorAction SilentlyContinue))
  wsl.exe --shutdown
  Start-Sleep -Seconds 3
  if ($useOptimize) {
    Write-Output 'Optimize-VHD (Hyper-V)…'
    Optimize-VHD -Path $d.Vhd -Mode Full
  } else {
    Write-Output 'diskpart compact vdisk…'
    $tmp = Join-Path $env:TEMP 'omnitux-compact.txt'
    $lines = @("select vdisk file=`"$($d.Vhd)`"", 'attach vdisk readonly', 'compact vdisk', 'detach vdisk')
    [IO.File]::WriteAllLines($tmp, $lines)
    diskpart /s $tmp
    Remove-Item $tmp -ErrorAction SilentlyContinue
  }
  $after = (Get-Item -LiteralPath $d.Vhd).Length
  Write-Output ("Wynik: {0} -> {1} (odzyskano {2})" -f (Format-Size $before), (Format-Size $after), (Format-Size ([math]::Max(0, $before - $after))))
}

switch ($action) {
  'list' {
    $rows = @(Get-Distros | ForEach-Object {
      $len = (Get-Item -LiteralPath $_.Vhd).Length
      [ordered]@{ distro = $_.Name; size = (Format-Size $len); sparse = (Get-Sparse $_.Vhd); path = $_.Vhd }
    })
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'compact' {
    $d = Get-Distros | Where-Object { $_.Name -eq $env:OMNITUX_ROW_DISTRO } | Select-Object -First 1
    if (-not $d) { Write-Output 'Nie znaleziono dysku dystrybucji.'; exit 1 }
    Compact-One $d
  }
  'compact-all' {
    foreach ($d in (Get-Distros)) { Compact-One $d; Write-Output '' }
  }
  'sparse' {
    $n = $env:OMNITUX_ROW_DISTRO
    wsl.exe --shutdown
    wsl.exe --manage $n --set-sparse true
    if ($LASTEXITCODE -ne 0) { Write-Output 'Nie udało się. Tryb sparse wymaga WSL 2.0 lub nowszego (wsl --update).'; exit 1 }
    Write-Output "Dysk $n jest teraz sparse: zwolnione miejsce wraca do Windows samo."
  }
  'reveal' { Start-Process explorer.exe -ArgumentList "/select,`"$env:OMNITUX_ROW_PATH`"" }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
