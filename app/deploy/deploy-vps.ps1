[CmdletBinding()]
param([switch]$Check)

$ErrorActionPreference = 'Stop'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$runner = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'deploy-vps.sh')

function Invoke-Remote([string]$Mode, [string]$ReleaseName = '') {
    $runner | & ssh racknerd1 "set -o pipefail; tr -d '\r' | bash -s -- '$Mode' '$ReleaseName'"
    if ($LASTEXITCODE -ne 0) { throw "VPS 步骤失败（$Mode）。" }
}

if ($Check) {
    Invoke-Remote 'check'
    return
}

Push-Location -LiteralPath $project
$artifact = $null
try {
    $changes = & git status --porcelain -- app
    if ($LASTEXITCODE -ne 0) { throw '读取 Git 状态失败。' }
    if ($changes) { throw 'app/ 下有未提交的改动，请先提交要上线的版本。' }

    $version = & python -B app/app.py --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^\d+\.\d+\.\d+([.-][a-z0-9]+)*$') { throw '读取应用版本失败。' }
    $revision = & git rev-parse --short=10 HEAD
    if ($LASTEXITCODE -ne 0) { throw '读取发布提交失败。' }
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
    $release = "$version-$revision-$stamp"

    & python -B -m unittest discover -s app
    if ($LASTEXITCODE -ne 0) { throw '本地测试失败。' }
    foreach ($script in (Get-ChildItem -LiteralPath 'app/static' -Filter '*.js' -File)) {
        & node --check $script.FullName
        if ($LASTEXITCODE -ne 0) { throw "脚本语法检查失败（$script）。" }
    }

    $artifact = Join-Path ([IO.Path]::GetTempPath()) "social-seating-$release.tar.gz"
    & git archive --format=tar.gz "--output=$artifact" $revision -- app/app.py app/coordination.py app/profiles.py app/venue.py app/event.json app/static
    if ($LASTEXITCODE -ne 0) { throw '生成发布包失败。' }

    Invoke-Remote 'prepare' $release
    & scp $artifact "racknerd1:/opt/social-seating/releases/$release/social-seating.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw '上传发布包失败。' }
    Invoke-Remote 'activate' $release
} finally {
    if ($artifact -and (Test-Path -LiteralPath $artifact)) {
        & trash --verbose ($artifact.Replace('\', '/'))
        if ($LASTEXITCODE -ne 0) { Write-Warning "发布包回收失败，请检查 $artifact。" }
    }
    Pop-Location
}
