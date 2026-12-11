<#
  labs-portal -- publish to CloudBase as an INDEPENDENT static-hosting app.
  App name : labs-portal   (env workbuddy-test-d5g2lnakd72ad42fc)
  Live URL : https://labs-portal-workbuddy-test-d5g2lnakd72ad42fc.webapps.tcloudbase.com/

  The app is declared in cloudbaserc.json ("app" block), so plain "tcb deploy" now targets
  the app itself -- it no longer touches the main site root (that footgun was removed by
  deleting the "hosting" block). Do not add a hosting block back.

  usage:
    .\deploy.ps1 -DryRun          show the deployment plan only
    .\deploy.ps1                  publish site/ as a new version of the app
    .\deploy.ps1 -ListVersions    list published versions (rollback = redeploy an old one)

  Requires CloudBase CLI: default D:\DSH=WORK\.tcbkit\tcb.cmd, override with env TCB_BIN.
  NOTE: keep this file ASCII-only (Windows PowerShell 5.1 misparses BOM-less UTF-8 with CJK text).
#>
param(
    [switch]$DryRun,
    [switch]$ListVersions
)

# 'Continue': the CLI writes progress to stderr; under 'Stop' PowerShell 5.1 turns that
# into a terminating NativeCommandError. We check $LASTEXITCODE ourselves instead.
$ErrorActionPreference = 'Continue'

$tcb    = if ($env:TCB_BIN) { $env:TCB_BIN } else { 'D:\DSH=WORK\.tcbkit\tcb.cmd' }
$envId  = 'workbuddy-test-d5g2lnakd72ad42fc'
$app    = 'labs-portal'

if (-not (Test-Path $tcb)) {
    Write-Host "CloudBase CLI not found: $tcb" -ForegroundColor Red
    Write-Host 'Set env var TCB_BIN to a working tcb.cmd (see README-DEPLOY.md)' -ForegroundColor Red
    exit 2
}

Push-Location $PSScriptRoot

if ($ListVersions) {
    $out = & $tcb app versions list $app --env-id $envId 2>&1 | ForEach-Object { $_.ToString() }
    $out | ForEach-Object { Write-Host $_ }
    Pop-Location
    exit $LASTEXITCODE
}

$files = Get-ChildItem (Join-Path $PSScriptRoot 'site') -Recurse -File
$mb    = [math]::Round((($files | Measure-Object Length -Sum).Sum / 1MB), 2)

Write-Host '== labs-portal -> CloudBase static hosting app ==' -ForegroundColor Cyan
Write-Host "  env  : $envId"
Write-Host "  app  : $app (framework static, output site/)"
Write-Host "  files: $($files.Count) ($mb MB)"
Write-Host "  url  : https://$app-$envId.webapps.tcloudbase.com/"

if ($DryRun) {
    $out = & $tcb deploy --dry-run 2>&1 | ForEach-Object { $_.ToString() }
    $code = $LASTEXITCODE
    $out | ForEach-Object { Write-Host $_ }
    Pop-Location
    if ($code -ne 0) { Write-Host "dry-run failed (exit $code)" -ForegroundColor Red }
    exit $code
}

Write-Host '== publishing ==' -ForegroundColor Cyan
$out  = & $tcb deploy --yes 2>&1 | ForEach-Object { $_.ToString() }
$code = $LASTEXITCODE
$out | ForEach-Object { Write-Host $_ }

if ($code -eq 0) {
    Write-Host '== current app state ==' -ForegroundColor Cyan
    $info = & $tcb app info $app --env-id $envId 2>&1 | ForEach-Object { $_.ToString() }
    $info | Where-Object { $_ -match 'Access URL|Current version|Build status' } | ForEach-Object { Write-Host $_ }
    Write-Host '== done ==' -ForegroundColor Green
} else {
    Write-Host "deploy failed (exit $code)" -ForegroundColor Red
}
Pop-Location
exit $code
