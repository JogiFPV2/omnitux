# Lista dystrybucji i aktualizacja wszystkich po kolei.
$action = $env:OMNITUX_ACTION
$skip = @("$env:OMNITUX_SET_SKIP" -split '[,; ]+' | Where-Object { $_ })

function Get-Distros {
  $root = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
  if (-not (Test-Path $root)) { return @() }
  Get-ChildItem $root | ForEach-Object { (Get-ItemProperty $_.PSPath).DistributionName } | Where-Object { $_ }
}
function Get-Running { @(wsl.exe --list --running --quiet 2>$null | ForEach-Object { ($_ -replace "`0", '').Trim() } | Where-Object { $_ }) }

switch ($action) {
  'list' {
    $running = Get-Running
    $rows = @(Get-Distros | Sort-Object | ForEach-Object {
      $st = 'zatrzymana'
      if ($running -contains $_) { $st = 'działa' }
      $note = ''
      if ($skip -contains $_) { $note = 'pomijana' }
      [ordered]@{ distro = $_; state = $st; note = $note }
    })
    ConvertTo-Json -InputObject $rows -Compress -Depth 3
  }
  'update-all' {
    $script = [IO.File]::ReadAllText((Join-Path $env:OMNITUX_PLUGIN_DIR 'update.sh')) -replace "`r`n", "`n"
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($script))
    $running = Get-Running
    $ok = 0; $bad = @()
    foreach ($d in (Get-Distros | Sort-Object)) {
      if ($skip -contains $d) { Write-Output ">>> $d - pomijam (ustawienia)"; continue }
      if ("$env:OMNITUX_SET_ONLYRUNNING" -eq 'true' -and -not ($running -contains $d)) { Write-Output ">>> $d - pomijam (zatrzymana)"; continue }
      Write-Output ''
      Write-Output ">>> $d"
      # Skrypt idzie jako base64, zeby PowerShell nie zepsul cudzyslowow w argumentach.
      wsl.exe -d $d -u root --exec bash -c "echo $b64 | base64 -d | bash"
      if ($LASTEXITCODE -eq 0) { $ok++ } else { $bad += $d }
      if ("$env:OMNITUX_SET_STOPAFTER" -eq 'true' -and -not ($running -contains $d)) { wsl.exe --terminate $d | Out-Null }
    }
    Write-Output ''
    Write-Output "Zaktualizowano: $ok"
    if ($bad.Count -gt 0) { Write-Output ("Błędy: " + ($bad -join ', ')); exit 1 }
  }
  'update-wsl' { wsl.exe --update }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
