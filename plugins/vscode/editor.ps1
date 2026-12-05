# Akcje po stronie Windows: rozszerzenie WSL dla edytora, Eksplorator, terminal w folderze projektu.
$action = $env:OMNITUX_ACTION
$distro = $env:OMNITUX_DISTRO
$path = $env:OMNITUX_ROW_PATH

function Find-Cli([string]$editor) {
  $names = @{ vscode = 'code'; cursor = 'cursor'; windsurf = 'windsurf'; 'vscode-insiders' = 'code-insiders' }
  $n = $names[$editor]
  $c = Get-Command "$n.cmd", $n -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.Source }
  $cands = @(
    "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd",
    "$env:ProgramFiles\Microsoft VS Code\bin\code.cmd",
    "$env:LOCALAPPDATA\Programs\cursor\resources\app\bin\cursor.cmd",
    "$env:LOCALAPPDATA\Programs\Windsurf\bin\windsurf.cmd"
  ) | Where-Object { $_ -like "*\$n.cmd" }
  foreach ($p in $cands) { if (Test-Path -LiteralPath $p) { return $p } }
  return $null
}

switch ($action) {
  'extension' {
    $ed = "$env:OMNITUX_SET_EDITOR"; if (-not $ed) { $ed = 'vscode' }
    $cli = Find-Cli $ed
    if (-not $cli) { Write-Output "Nie znalazłem edytora ($ed). Zainstaluj go albo zmień edytor w ustawieniach."; exit 1 }
    $ext = 'ms-vscode-remote.remote-wsl'
    if ($ed -eq 'cursor') { $ext = 'anysphere.remote-wsl' }
    & $cli --install-extension $ext
    & $cli --list-extensions | Select-String -SimpleMatch 'wsl'
  }
  'explorer' {
    $unc = "\\wsl.localhost\$distro" + ($path -replace '/', '\')
    Start-Process explorer.exe -ArgumentList "`"$unc`""
  }
  'terminal' {
    $wt = Get-Command wt.exe -ErrorAction SilentlyContinue
    if ($wt) { Start-Process wt.exe -ArgumentList @('-w', '0', 'nt', 'wsl.exe', '-d', $distro, '--cd', "`"$path`"") }
    else { Start-Process wsl.exe -ArgumentList @('-d', $distro, '--cd', "`"$path`"") }
  }
  'detect' {
    foreach ($e in @('vscode', 'cursor', 'windsurf')) {
      $c = Find-Cli $e
      if ($c) { Write-Output "$e : $c" } else { Write-Output "$e : brak" }
    }
  }
  default { Write-Output "Nieznana akcja: $action"; exit 1 }
}
