$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
$env:Path = "$cargoBin;$env:Path"

Push-Location $projectRoot
try {
    node scripts\prepare-build.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Version preparation failed.' }
    node scripts\build-release.mjs build
    if ($LASTEXITCODE -ne 0) { throw 'Release build or privacy check failed.' }

    $artifactsRoot = [System.IO.Path]::GetFullPath((Join-Path $projectRoot 'artifacts\portable'))
    $portableRoot = [System.IO.Path]::GetFullPath((Join-Path $artifactsRoot 'MoveMgr-win-x64'))
    if (-not $portableRoot.StartsWith($artifactsRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'Portable output path escaped the artifacts directory.'
    }
    New-Item -ItemType Directory -Path $portableRoot -Force | Out-Null
    $builtExe = Join-Path $projectRoot 'src-tauri\target\release\MoveMgr.exe'
    $readme = Join-Path $projectRoot 'portable\PORTABLE_README.txt'
    $versionInfo = Get-Content -LiteralPath (Join-Path $projectRoot 'version.json') -Encoding UTF8 | ConvertFrom-Json
    $mainExe = Join-Path $portableRoot 'MoveMgr.exe'
    $launchExe = $mainExe
    try {
        Copy-Item -LiteralPath $builtExe -Destination $mainExe -Force
    } catch {
        $running = @(Get-Process -Name 'MoveMgr' -ErrorAction SilentlyContinue | Where-Object {
            $_.Path -eq $mainExe
        }).Count -gt 0
        if (-not $running) { throw }
        $launchExe = Join-Path $portableRoot "MoveMgr-$($versionInfo.version).exe"
        Copy-Item -LiteralPath $builtExe -Destination $launchExe -Force
        Write-Warning 'MoveMgr.exe is running. Close the old app, then launch the versioned EXE below.'
    }
    Copy-Item -LiteralPath $readme -Destination (Join-Path $portableRoot 'PORTABLE_README.txt') -Force
    Write-Output "Portable build: $launchExe"

    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zipPath = Join-Path $projectRoot "artifacts\MoveMgr-windows-portable-v$($versionInfo.version).zip"
    $tempZip = "$zipPath.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        $zip = [System.IO.Compression.ZipFile]::Open($tempZip, [System.IO.Compression.ZipArchiveMode]::Create)
        try {
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $builtExe, 'MoveMgr-win-x64/MoveMgr.exe')
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $readme, 'MoveMgr-win-x64/PORTABLE_README.txt')
        } finally {
            $zip.Dispose()
        }
        Move-Item -LiteralPath $tempZip -Destination $zipPath -Force
        Write-Output "Portable release archive: $zipPath"
    } finally {
        if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip -Force }
    }
} finally {
    Pop-Location
}
