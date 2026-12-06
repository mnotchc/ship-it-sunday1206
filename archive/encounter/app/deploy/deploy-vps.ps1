[CmdletBinding(DefaultParameterSetName = 'Check')]
param(
    [Parameter(ParameterSetName = 'Check')]
    [switch]$Check,

    [Parameter(ParameterSetName = 'Check')]
    [ValidatePattern('^[0-9][a-z0-9-]{0,39}$')]
    [string]$Against,

    [Parameter(Mandatory, ParameterSetName = 'Deploy')]
    [ValidatePattern('^[0-9][a-z0-9-]{0,39}$')]
    [string]$Release
)

$ErrorActionPreference = 'Stop'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$runner = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'deploy-vps.sh')

function Invoke-Remote([string]$Mode, [string]$ReleaseName = '') {
    $runner | & ssh racknerd1 "set -o pipefail; tr -d '\r' | bash -s -- $Mode $ReleaseName"
    if ($LASTEXITCODE -ne 0) { throw "VPS 步骤失败（$Mode）。" }
}

if ($PSCmdlet.ParameterSetName -eq 'Check') {
    Invoke-Remote 'check' $Against
    return
}

Push-Location -LiteralPath $project
try {
    $artifact = "app/data/releases/$Release/encounter.tar.gz"
    $directory = Split-Path -Parent $artifact
    if (Test-Path -LiteralPath $directory) { throw "发布目录已存在，请使用新的发布名（$Release）。" }

    $testOutput = & npm --prefix app test 2>&1
    if ($LASTEXITCODE -ne 0) {
        $testOutput | Write-Output
        throw '本地测试未通过。'
    }
    Write-Output '本地测试通过。'

    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    & tar -czf $artifact app/src app/public app/config app/package.json app/deploy/nginx.conf app/deploy/verify-db.mjs
    if ($LASTEXITCODE -ne 0) { throw '生成发布包失败。' }
    Write-Output "本地发布包：$artifact"

    Invoke-Remote 'prepare' $Release
    & scp $artifact "racknerd1:/opt/ship-it-web/releases/$Release/encounter.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw '上传发布包失败。' }
    Invoke-Remote 'activate' $Release
} finally {
    Pop-Location
}
