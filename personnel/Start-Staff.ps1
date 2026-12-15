#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z][A-Za-z0-9_]{0,62}$')][string]$Database='park_staff',
    [ValidateRange(1,65535)][int]$DatabasePort=3306,
    [ValidateRange(1024,65535)][int]$Port=8081,
    [switch]$UseBuiltJar,
    [switch]$WithMap,
    [ValidateRange(0,86400)][int]$SessionSeconds=0,
    [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
$java=(Get-Command java.exe -ErrorAction Stop).Source
if ($WithMap -and ($Port -ne 8081 -or (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue))) {
    throw 'Combined mode needs the default ports 8081 and 8765 free.'
}
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Port $Port is already in use. Do not run two personnel services."
}
if (!$UseBuiltJar) {
    Push-Location -LiteralPath $PSScriptRoot
    try {
        & mvn.cmd -B package
        if ($LASTEXITCODE) { throw 'Maven failed. Check JDK 21 and Maven.' }
    } finally { Pop-Location }
}
$jar=Get-Item -LiteralPath (Join-Path $PSScriptRoot 'target\park-personnel-1.0.0.jar')
$process=[Diagnostics.ProcessStartInfo]::new()
$process.FileName=$java
$process.WorkingDirectory=$jar.DirectoryName
$process.UseShellExecute=$false
$process.Arguments='-Xmx384m -jar park-personnel-1.0.0.jar'
$vars=$process.EnvironmentVariables
$vars['SERVER_PORT']=[string]$Port
$vars['SPRING_DATASOURCE_URL']=('jdbc:mysql://127.0.0.1:{0}/{1}?serverTimezone=Asia/Shanghai' -f $DatabasePort,$Database)
if (!$vars['SPRING_DATASOURCE_USERNAME']) {
    $vars['SPRING_DATASOURCE_USERNAME']=Read-Host 'Local MySQL user'
}
if (!$vars['SPRING_DATASOURCE_PASSWORD']) {
    $password=Read-Host -AsSecureString 'Local MySQL password'
    $vars['SPRING_DATASOURCE_PASSWORD']=[Net.NetworkCredential]::new('', $password).Password
}
if (!$vars['JWT_SECRET']) {
    $bytes=New-Object byte[] 48
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $vars['JWT_SECRET']=[Convert]::ToBase64String($bytes)
}
$service=[Diagnostics.Process]::Start($process)
$vars.Clear()
try {
$root="http://127.0.0.1:$Port"
$clock=[Diagnostics.Stopwatch]::StartNew()
while(!$service.HasExited) {
    try {
        $check=Invoke-RestMethod -Uri "$root/api/auth/setup" -TimeoutSec 3
        if ($check.code -eq 200) { break }
    } catch {
        if ($clock.Elapsed.TotalSeconds -gt 90) { throw "Check local MySQL and the application log. PID $($service.Id)" }
    }
    if ($clock.Elapsed.TotalSeconds -gt 90) { throw "Unexpected response on $Port" }
    Start-Sleep -Seconds 1
}
if ($service.HasExited) { throw 'Service exited before it was ready.' }
Write-Host "Personnel service: $root/staff/index.html"
if ($WithMap) {
    & (Join-Path (Split-Path -Parent $PSScriptRoot) 'run.ps1') -Web -Portal -NoBrowser:$NoBrowser -SessionSeconds $SessionSeconds
    return
}
if (!$NoBrowser) { Start-Process -FilePath "$root/staff/index.html" }
$service.WaitForExit()
if ($service.ExitCode) { throw 'Service stopped. See the preceding application log.' }
} finally {
    if (!$service.HasExited) { $service.Kill(); $null = $service.WaitForExit(10000) }
    $service.Dispose()
}
