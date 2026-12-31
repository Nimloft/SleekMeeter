$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\file-hash.ps1')

# Zip entries use forward slashes and keep the source folder as the top level.
# The package is reproducible: entries in a fixed (ordinal) order, each with the same fixed
# date, so the same files always make the same bytes. If nothing changed, the existing package
# is left alone, so building a release doesn't leave it showing as changed in git.
function New-Package($source, $destination) {
    # Use a unique intermediate filename so a failed build keeps the previous installer.
    $temporary = Join-Path $PSScriptRoot ('package-' + [guid]::NewGuid().ToString('N') + '.zip')
    $parent = Split-Path -Parent $source
    $stamp = [DateTimeOffset]::new(2026, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
    $sorted = [Collections.Generic.List[object]]::new()
    foreach ($file in Get-ChildItem -LiteralPath $source -Recurse -File) {
        $sorted.Add([pscustomobject]@{ Path = $file.FullName; Entry = $file.FullName.Substring($parent.Length + 1).Replace('\', '/') })
    }
    $sorted.Sort([Comparison[object]] { param($a, $b) [string]::CompareOrdinal($a.Entry, $b.Entry) })
    $zip = [IO.Compression.ZipFile]::Open($temporary, 'Create')
    try {
        foreach ($file in $sorted) {
            $entry = $zip.CreateEntry($file.Entry, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = $stamp
            $out = $entry.Open()
            $in = [IO.File]::OpenRead($file.Path)
            try { $in.CopyTo($out) } finally { $in.Dispose(); $out.Dispose() }
        }
    } finally {
        $zip.Dispose()
    }
    if ((Test-Path -LiteralPath $destination) -and
        (Get-SleekmeeterSha256 $temporary) -eq (Get-SleekmeeterSha256 $destination)) {
        Remove-Item -LiteralPath $temporary -Force
        return
    }
    Move-Item -LiteralPath $temporary -Destination $destination -Force
}

$pluginDirectory = Join-Path $PSScriptRoot 'com.nimloft.sleekmeeter.sdPlugin'
$manifestFile = Join-Path $pluginDirectory 'manifest.json'
$raw = [IO.File]::ReadAllText($manifestFile)
$manifest = $raw | ConvertFrom-Json
# Stream Deck requires four numeric components, and never less than the lowest version
# below. Raise its fourth part when the plugin changes again after a beta of the same app version (0.25.0-beta.1 had 0.25.0.0, beta.2 0.25.0.1, beta.3 0.25.0.2, beta.4 0.25.0.3, beta.5 0.25.0.5, beta.6 0.25.0.6; 1.0.0 has 1.0.0.0).
$appVersion = (Get-Content -Raw -LiteralPath (Join-Path (Split-Path $PSScriptRoot -Parent) 'package.json') | ConvertFrom-Json).version
if ($appVersion -notmatch '^(\d+\.\d+\.\d+)(?:[-+].*)?$') { throw "Invalid app version: $appVersion" }
$pluginVersion = "$($Matches[1]).0"
if ([version]$pluginVersion -lt [version]'1.0.0.0') { $pluginVersion = '1.0.0.0' }
if ($manifest.UUID -ne 'com.nimloft.sleekmeeter' -or $manifest.Actions.Count -ne 43) {
    throw 'Unexpected plugin identity or action count; refusing to package.'
}
# The settings panel's words, from de.json and the others.
& node (Join-Path $PSScriptRoot 'lang.mjs')
if ($LASTEXITCODE) { throw 'Could not make the plugin language files' }
foreach ($requiredFile in @('de.json', 'fr.json', 'es.json', 'ja.json', 'ui\i18n.js', 'ui\lang.js', 'bin\plugin.js', 'bin\ws.js', 'bin\studio.js', 'bin\media-session.js', 'bin\media-session.ps1', 'bin\symbols.json', 'ui\pi.html', 'layouts\channel.json')) {
    if (-not (Test-Path -LiteralPath (Join-Path $pluginDirectory $requiredFile))) { throw "Missing $requiredFile" }
}
if ($manifest.Version -ne $pluginVersion) {
    $updated = $raw -replace '(?m)^  "Version": "[^"]+"', ('  "Version": "' + $pluginVersion + '"')
    $manifest = $updated | ConvertFrom-Json
    if ($manifest.Version -ne $pluginVersion) { throw 'Could not update the plugin version' }
    [IO.File]::WriteAllText($manifestFile, $updated, [Text.UTF8Encoding]::new($false))
}
& (Join-Path $PSScriptRoot 'profile.ps1')
New-Package $pluginDirectory (Join-Path $PSScriptRoot 'Sleekmeeter-Studio.streamDeckPlugin')
Write-Output "Packaged Sleekmeeter-Studio.streamDeckPlugin (version $($manifest.Version))"

$iconDirectory = Join-Path $PSScriptRoot 'icons\com.minimalhandle.studio.apps.sdIconPack'
$iconManifest = Get-Content -Raw -LiteralPath (Join-Path $iconDirectory 'manifest.json') | ConvertFrom-Json
$iconCount = (Get-ChildItem -LiteralPath (Join-Path $iconDirectory 'icons') -File).Count
if ($iconCount -ne 425) { throw "Expected 425 icons, found $iconCount; refusing to package." }
New-Package $iconDirectory (Join-Path $PSScriptRoot 'Sleekmeeter-Studio-Icons.streamDeckIconPack')
Write-Output "Packaged Sleekmeeter-Studio-Icons.streamDeckIconPack (version $($iconManifest.Version), $iconCount icons)"
