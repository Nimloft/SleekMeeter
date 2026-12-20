# Copies the published 0.24.0 release from Nimloft/SleekMeeter to a stand-in repo at
# minimalhandle/SleekMeeter, so copies from before the move to Nimloft can update in the app.
#
# Why: 0.23.x and 0.24.0-beta.1..6 read releases from minimalhandle/SleekMeeter (GitHub redirects
# that to Nimloft) but install only from links under minimalhandle/, so a Nimloft link fails.
# 0.24.0-beta.7 and later read Nimloft and accept both owners, so they never need the stand-in.
# Only 0.24.0 goes here: once a copy is on 0.24.0 it reads Nimloft.
#
# Creating the repo removes GitHub's redirect from minimalhandle/SleekMeeter to Nimloft (old
# links then land on the stand-in's README, which points to Nimloft).
#
# Run from the repo root AFTER publishing 0.24.0 on Nimloft (not while it's a draft):
#   powershell -File scripts\publish-standin.ps1 -DryRun   # checks, downloads, changes nothing
#   powershell -File scripts\publish-standin.ps1
#
# Rehearsal on a published test version, into a throwaway repo (leaves the real addresses alone):
#   powershell -File scripts\publish-standin.ps1 -Version 0.24.0-beta.8 -Source Nimloft/SleekMeeter-beta -Standin minimalhandle/standin-rehearsal -Rehearsal
#   (then delete the throwaway repo: gh repo delete minimalhandle/standin-rehearsal)
param(
    [string]$Version = '0.24.0',
    [string]$Source = 'Nimloft/SleekMeeter',
    [string]$Standin = 'minimalhandle/SleekMeeter',
    # Allows a pre-release, and only into a repo other than the real stand-in addresses.
    [switch]$Rehearsal,
    [switch]$DryRun
)
# Not 'Stop': in Windows PowerShell, anything gh or git writes to stderr would end the script.
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$source = $Source
$standin = $Standin
$tag = "v$Version"

if ($Rehearsal) {
    if (@('minimalhandle/SleekMeeter', 'minimalhandle/SleekMeeter-beta') -contains $standin) { throw "A rehearsal can't use the real stand-in address $standin. Pick a throwaway repo name." }
} else {
    if ($Version -match '-') { throw "$Version is a pre-release. The stand-in holds only the full release." }
}

# 1. The release must be published on Nimloft, with the installer the old updater looks for.
$rel = gh release view $tag --repo $source --json isDraft,isPrerelease,name,body,assets 2>$null | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $rel) { throw "No release $tag on $source yet." }
if ($rel.isDraft) { throw "$tag on $source is still a draft. Publish it first." }
if ($rel.isPrerelease -and -not $Rehearsal) { throw "$tag on $source is marked pre-release." }
$names = $rel.assets | ForEach-Object { $_.name }
if ($names -notcontains "Sleekmeeter-$Version-setup.exe") { throw "$tag on $source has no Sleekmeeter-$Version-setup.exe." }
Write-Host "Found $tag on ${source}: $($names -join ', ')"

# 2. The old address must still be the redirect, or already this stand-in.
$view = gh repo view $standin --json nameWithOwner 2>$null | ConvertFrom-Json
$exists = $false
if ($LASTEXITCODE -eq 0 -and $view) {
    if ($view.nameWithOwner -eq $standin) {
        $exists = $true
        gh release view $tag --repo $standin --json name 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { throw "$standin already has $tag. Nothing to do." }
        Write-Host "$standin already exists as a stand-in; adding $tag to it."
    } elseif ($view.nameWithOwner -ne $source) {
        throw "$standin points to $($view.nameWithOwner), not $source. Check it by hand."
    } else {
        Write-Host "$standin redirects to $source now; this will replace the redirect with a stand-in repo."
    }
}

# 3. Download the release's files, unchanged, so GitHub's sha256 digests match.
$work = Join-Path ([IO.Path]::GetTempPath()) ('sleekmeeter-standin-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work -ErrorAction Stop | Out-Null
$files = Join-Path $work 'files'
gh release download $tag --repo $source --dir $files
if ($LASTEXITCODE -ne 0) { throw "Couldn't download $tag from $source" }
$downloaded = Get-ChildItem $files
foreach ($a in $rel.assets) {
    $f = $downloaded | Where-Object Name -eq $a.name
    if (-not $f) { throw "Missing $($a.name) after download." }
    if ($a.digest -and $a.digest.StartsWith('sha256:')) {
        $want = $a.digest.Substring(7)
        $got = (Get-FileHash $f.FullName -Algorithm SHA256).Hash.ToLower()
        if ($got -ne $want) { throw "$($a.name): sha256 $got doesn't match GitHub's $want" }
    }
}
Write-Host "Downloaded and checked $($downloaded.Count) files in $files"

# Notes: Nimloft's notes, with a line saying where Sleekmeeter lives now.
$body = "**Sleekmeeter has moved to [Nimloft/SleekMeeter](https://github.com/Nimloft/SleekMeeter).** This copy of $Version is here so older versions can update from the app; after updating, Sleekmeeter gets its updates from Nimloft.`n`n$($rel.body)"
$notesFile = Join-Path $work 'notes.md'
[IO.File]::WriteAllText($notesFile, $body, (New-Object Text.UTF8Encoding $false))

if ($DryRun) {
    Write-Host "Dry run: would create $standin (if needed) and release $tag there with these files and $notesFile. Nothing changed."
    return
}

# 4. Create the stand-in repo with its README (one commit is needed before it can hold releases).
if (-not $exists) {
    $seed = Join-Path $work 'repo'
    New-Item -ItemType Directory $seed -ErrorAction Stop | Out-Null
    Copy-Item (Join-Path $PSScriptRoot 'standin-README.md') (Join-Path $seed 'README.md') -ErrorAction Stop
    git -C $seed init -q -b main
    git -C $seed add README.md
    # Same author as this repo's commits: the identity may be set only for this repo.
    $name = git -C $root config user.name
    $email = git -C $root config user.email
    git -C $seed -c "user.name=$name" -c "user.email=$email" commit -q -m 'Sleekmeeter has moved to Nimloft'
    if ($LASTEXITCODE -ne 0) { throw "Couldn't prepare the first commit for $standin" }
    gh repo create $standin --public --description "Moved to Nimloft/SleekMeeter. Holds $Version so older versions can update." --source $seed --push
    if ($LASTEXITCODE -ne 0) { throw "Couldn't create $standin" }
}

# 5. The release, as the repo's latest.
gh release create $tag --repo $standin --title $rel.name --target main --latest --notes-file $notesFile @($downloaded.FullName)
if ($LASTEXITCODE -ne 0) { throw "Couldn't create $tag on $standin" }

# 6. Check it the way 0.23 does: the API's newest release, with download links under minimalhandle.
$check = gh api "repos/$standin/releases?per_page=20" | ConvertFrom-Json
$top = $check | Where-Object { -not $_.draft } | Select-Object -First 1
$bad = $top.assets | Where-Object { -not $_.browser_download_url.ToLower().StartsWith("https://github.com/$standin/releases/download/".ToLower()) }
if ($top.tag_name -ne $tag -or $bad) { throw "The stand-in's release doesn't look right; check https://github.com/$standin/releases" }
Write-Host "Stand-in ready: https://github.com/$standin/releases/tag/$tag"
