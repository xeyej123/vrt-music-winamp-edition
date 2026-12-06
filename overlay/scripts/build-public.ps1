param([string]$Zig = 'zig')

$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & (Join-Path $PSScriptRoot 'build-native.ps1') -Zig $Zig
    & .\node_modules\.bin\electron-builder.cmd --config scripts/public-win.cjs --win nsis portable --x64 --config.npmRebuild=false --config.electronDist=node_modules/electron/dist --publish never
    if ($LASTEXITCODE -ne 0) { throw "Сборка завершилась с кодом $LASTEXITCODE." }
} finally {
    Pop-Location
}
