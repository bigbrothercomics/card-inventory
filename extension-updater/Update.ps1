# Updates the All Seeing Inventory Chrome extension folder from GitHub. Run through Update.bat (which sits inside the extension folder).
# Keeps secret.js (the store key) and anything else that is not part of the extension; never uploads anything.
param([string]$Target)
$ErrorActionPreference = 'Stop'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $Target = $Target.Trim().TrimEnd('\')
  if (-not (Test-Path "$Target\manifest.json")) { throw "This is not the extension folder (no manifest.json in $Target)." }
  function Get-Ver($p) { try { (Get-Content "$p\manifest.json" -Raw | ConvertFrom-Json).version } catch { 'unknown' } }
  $old = Get-Ver $Target

  # The store key: keep secret.js; if this PC still has the older version (key written inside background.js), copy the key out first.
  if (-not (Test-Path "$Target\secret.js")) {
    $bg = ''
    if (Test-Path "$Target\background.js") { $bg = Get-Content "$Target\background.js" -Raw }
    if ($bg -match "BUILT_IN_KEY\s*=\s*'([0-9a-fA-F]+)'") {
      Set-Content -Path "$Target\secret.js" -Encoding ASCII -Value ("// The store key for the All Seeing Inventory extension. Never upload this file to GitHub. Update.bat leaves it alone.`r`nself.BUILT_IN_KEY = '" + $Matches[1] + "';")
      Write-Host 'Saved the store key into secret.js.'
    } else {
      throw 'secret.js (the store key) is missing and could not be found in the old files. Copy secret.js from another PC into this folder, then run this again.'
    }
  }

  $work = Join-Path $env:TEMP ('asi-ext-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    Write-Host 'Downloading the latest extension from GitHub...'
    $zip = Join-Path $work 'repo.zip'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/bigbrothercomics/card-inventory/archive/refs/heads/main.zip' -OutFile $zip
    Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'x') -Force
    $src = Get-ChildItem -Path (Join-Path $work 'x') -Directory | Select-Object -First 1 | ForEach-Object { Join-Path $_.FullName 'extension' }
    if (-not $src -or -not (Test-Path "$src\manifest.json")) { throw 'The download did not contain the extension folder.' }
    Get-ChildItem -Path $src -Force | Where-Object { $_.Name -ne 'secret.js' } | ForEach-Object { Copy-Item -Path $_.FullName -Destination $Target -Recurse -Force }
  } finally { Remove-Item -Path $work -Recurse -Force -ErrorAction SilentlyContinue }

  $new = Get-Ver $Target
  Write-Host ''
  if ($old -eq $new) { Write-Host "Done. You already had the latest version ($new); files were refreshed anyway." -ForegroundColor Green }
  else { Write-Host "Done. Updated from version $old to version $new." -ForegroundColor Green }
  Write-Host ''
  Write-Host 'Last step: in Chrome open chrome://extensions (opening it now), press the reload arrow on'
  Write-Host '"All Seeing Inventory for Scryfall", then refresh any open Scryfall tabs.'
  try { Start-Process 'chrome.exe' 'chrome://extensions' } catch { }
} catch {
  Write-Host ''
  Write-Host ('Update failed: ' + $_.Exception.Message) -ForegroundColor Red
  Write-Host 'Nothing else was changed. Check the internet connection and try again, or tell Claude.'
  exit 1
}
