param([string]$Zig = 'zig')
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    Push-Location native
    try {
        & $Zig rc /fo icons.res icons.rc
        if ($LASTEXITCODE -ne 0) { throw "Zig resource compiler exited with code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
    & $Zig cc -target x86-windows-gnu -O2 -s -shared native/ml_yaamp.c native/icons.res -o native/ml_yaamp.dll -lcomctl32 -luser32 -lgdi32
    if ($LASTEXITCODE -ne 0) { throw "Zig exited with code $LASTEXITCODE" }
} finally {
    Pop-Location
}
