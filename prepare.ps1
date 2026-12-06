param(
    [string]$Destination = (Join-Path $PSScriptRoot 'local-build')
)

$ErrorActionPreference = 'Stop'
$upstream = 'https://github.com/umnik1/yaamp.git'
$revision = '5423d5ec02ed98e3df156de2162d7ee8b50cef60'
$overlay = Join-Path $PSScriptRoot 'overlay'

if (Test-Path -LiteralPath $Destination) {
    throw "Папка уже существует. Укажите новую папку через -Destination."
}

git -c core.longpaths=true clone --config core.longpaths=true $upstream $Destination
if ($LASTEXITCODE -ne 0) { throw 'Не удалось клонировать Yaamp.' }
git -C $Destination checkout --detach $revision
if ($LASTEXITCODE -ne 0) { throw 'Не удалось открыть базовый коммит Yaamp.' }

foreach ($file in Get-ChildItem -LiteralPath $overlay -Recurse -File -Force) {
    $relative = [IO.Path]::GetRelativePath($overlay, $file.FullName)
    $target = Join-Path $Destination $relative
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $target -Force
}

Write-Output (Resolve-Path -LiteralPath $Destination).Path
