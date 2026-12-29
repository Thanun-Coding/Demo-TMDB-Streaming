<#
.SYNOPSIS
    Packages Demo - TMDB Streaming into clean Chromium & Firefox Manifest V3 release ZIPs.
.DESCRIPTION
    Builds two browser-ready archives inside dist/:
      1. Demo-TMDB-Streaming-v<version>-chromium.zip  (Chrome, Edge, Brave, Opera, Vivaldi, Arc)
      2. Demo-TMDB-Streaming-v<version>-firefox.zip   (Firefox 121+, Zen, Floorp, LibreWolf)
    Plus SHA256SUMS.txt. Only runtime extension files are included (no docs, scripts, or dev clutter).
#>
param(
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $ProjectRoot "manifest.json"

if (-not (Test-Path $ManifestPath)) {
    throw "manifest.json not found at $ManifestPath"
}

$ManifestRaw = Get-Content -Path $ManifestPath -Raw -Encoding UTF8
$ManifestObj = $ManifestRaw | ConvertFrom-Json
$Version = [string]$ManifestObj.version
if (-not $Version) {
    throw "Missing version in manifest.json"
}

if (-not $OutputDir) {
    $OutputDir = Join-Path $ProjectRoot "dist"
}
if (-not (Test-Path $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
}

# Clean previous artifacts for this version
Get-ChildItem -Path $OutputDir -Filter "Demo-TMDB-Streaming-v$Version*" -ErrorAction SilentlyContinue | Remove-Item -Force

$RuntimeDirs = @(
    "background",
    "content",
    "icons",
    "player",
    "popup",
    "rules",
    "shared"
)

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Build-TargetArchive {
    param(
        [string]$TargetName,
        [string]$ManifestJsonText
    )

    $ZipPath = Join-Path $OutputDir "Demo-TMDB-Streaming-v$Version-$TargetName.zip"
    if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }

    $Archive = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
    $Count = 0

    try {
        # Write target-specific manifest.json
        $manifestEntry = $Archive.CreateEntry("manifest.json", [System.IO.Compression.CompressionLevel]::Optimal)
        $writer = New-Object System.IO.StreamWriter($manifestEntry.Open(), (New-Object System.Text.UTF8Encoding($false)))
        try {
            $writer.Write($ManifestJsonText)
        } finally {
            $writer.Dispose()
        }
        $Count++

        foreach ($dirName in $RuntimeDirs) {
            $fullDir = Join-Path $ProjectRoot $dirName
            if (-not (Test-Path $fullDir)) {
                throw "Required runtime directory missing: $dirName"
            }
            $files = Get-ChildItem -Path $fullDir -Recurse -File
            foreach ($f in $files) {
                $entryRel = $f.FullName.Substring($ProjectRoot.Length + 1).Replace('\', '/')
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $Archive,
                    $f.FullName,
                    $entryRel,
                    [System.IO.Compression.CompressionLevel]::Optimal
                ) | Out-Null
                $Count++
            }
        }
    }
    finally {
        $Archive.Dispose()
    }

    $Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLower()
    $Info = Get-Item $ZipPath
    Write-Host "[OK] $($Info.Name) ($Count files, $([Math]::Round($Info.Length / 1KB, 2)) KB)"
    Write-Host "     SHA-256: $Hash"
    return "$Hash  $($Info.Name)"
}

# 1. Chromium manifest (as-is)
$ChromiumManifest = $ManifestRaw

# 2. Firefox MV3 manifest (adds browser_specific_settings.gecko + ordered background.scripts)
$FirefoxObj = $ManifestRaw | ConvertFrom-Json
$FirefoxObj | Add-Member -NotePropertyName "browser_specific_settings" -NotePropertyValue ([ordered]@{
    gecko = [ordered]@{
        id                 = "demo-tmdb-streaming@thanun.dev"
        strict_min_version = "121.0"
    }
}) -Force
$FirefoxObj.background = [ordered]@{
    scripts = @(
        "shared/providers.js",
        "shared/storage.js",
        "shared/hls-engine.js",
        "background/background.js"
    )
}
$FirefoxManifest = $FirefoxObj | ConvertTo-Json -Depth 10

$SumLines = @()
$SumLines += Build-TargetArchive -TargetName "chromium" -ManifestJsonText $ChromiumManifest
$SumLines += Build-TargetArchive -TargetName "firefox"  -ManifestJsonText $FirefoxManifest

$SumsPath = Join-Path $OutputDir "SHA256SUMS.txt"
$SumLines | Set-Content -Path $SumsPath -Encoding ASCII
Write-Host "[OK] Checksums written to $SumsPath"
