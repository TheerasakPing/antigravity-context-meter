$ErrorActionPreference = "Stop"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 18+ is required. Install from https://nodejs.org/ and retry."
  exit 1
}
node "$PSScriptRoot\install.mjs" @args
exit $LASTEXITCODE
