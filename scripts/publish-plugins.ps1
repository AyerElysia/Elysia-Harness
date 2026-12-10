# Publish every plugin package in this suite to npm.
#
# Requires an authenticated npm session that belongs to the @elysium scope
# owner. Run 'npm login' once, then run this script. Use -DryRun to verify the
# packed contents without touching the registry.
param([switch]$DryRun)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$packages = @(
    'daybreak-sentinel',
    'flawless-ego',
    'hoarding-calico',
    'relentless-sword',
    'trickster-contraption'
)

$who = (npm whoami 2>$null)
if (-not $who) {
    throw 'npm is not authenticated. Run npm login first.'
}
Write-Host "Publishing as $who"

foreach ($package in $packages) {
    $directory = Join-Path $root $package
    if (-not (Test-Path (Join-Path $directory 'package.json'))) {
        throw "Missing package.json: $directory"
    }
    Push-Location $directory
    try {
        $arguments = @('publish', '--access', 'public')
        if ($DryRun) { $arguments += '--dry-run' }
        Write-Host "=== $package ==="
        npm @arguments
        if ($LASTEXITCODE -ne 0) { throw "npm publish failed for $package" }
    }
    finally {
        Pop-Location
    }
}

Write-Host 'All packages published.'
