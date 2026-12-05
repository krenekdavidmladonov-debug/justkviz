$ErrorActionPreference = 'Stop'
foreach ($location in @($PSScriptRoot, $env:LOCALAPPDATA)) {
  if ([IO.Path]::GetFullPath($location) -match '[\\/]Packages[\\/][^\\/]+[\\/]LocalCache(?:[\\/]|$)') {
    throw 'Virtualizovaná složka aplikace Microsoft Store. Spusťte pomocníka ze samostatného Windows PowerShellu mimo Codex a uložte balíček do %LOCALAPPDATA%\Programs\JustKvizMediaCompanion.'
  }
}
$root = $PSScriptRoot
$node = Join-Path $root 'bin\node.exe'
$client = Join-Path $root 'tools\media-companion\client.mjs'
if (-not (Test-Path -LiteralPath $node -PathType Leaf) -or -not (Test-Path -LiteralPath $client -PathType Leaf)) { throw 'Run Start.ps1 from the prepared portable package.' }
$child = Start-Process -FilePath $node -ArgumentList @('"' + $client + '"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
Write-Output ('Pomocník spuštěn. PID: ' + $child.Id)
