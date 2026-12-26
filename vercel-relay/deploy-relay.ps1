# Compatibility entry point for Windows PowerShell 5.1 and PowerShell 7.
# Cloudflare only. No relay secret, third-party upload or config rewrite.
[CmdletBinding()]
param(
    [switch] $CheckOnly,
    [switch] $TestOnly,
    [string] $SaveImage
)
$ErrorActionPreference = 'Stop'
if ($CheckOnly -and $TestOnly) { throw 'Choose one mode.' }
$runner = Join-Path (Split-Path -Parent $PSScriptRoot) 'cloudflare-worker\deploy.mjs'
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$mode = if ($CheckOnly) { 'check' } elseif ($TestOnly) { 'test' } else { 'deploy' }
$cliArgs = @($runner, $mode)
if ($SaveImage) { $cliArgs += [IO.Path]::GetFullPath($SaveImage) }
& $node @cliArgs
if ($LASTEXITCODE -ne 0) { throw "dada-proxy $mode failed (exit $LASTEXITCODE)." }
