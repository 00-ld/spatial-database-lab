#requires -Version 5.1
param([ValidateRange(1024,65535)][int]$Port = 8765, [switch]$AnonymousOnly, [Security.SecureString]$SessionToken)
$ErrorActionPreference = 'Stop'
$base = "http://localhost:$Port"
$protected = @(
    "$base/api/flow?frame=9",
    "$base/api/devices",
    "$base/api/patrol",
    "$base/api/patrol/schedule",
    "$base/api/patrol/coverage",
    'http://127.0.0.1:8081/api/auth/me',
    'http://127.0.0.1:8081/api/employee/page',
    'http://127.0.0.1:8081/api/employee/departments',
    'http://127.0.0.1:8081/api/auth/accounts'
)
foreach ($endpoint in $protected) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $endpoint -TimeoutSec 10 | Out-Null
        throw "Anonymous access unexpectedly succeeded at $endpoint"
    } catch [Net.WebException] {
        if ([int]$_.Exception.Response.StatusCode -ne 401) { throw }
    }
}
Write-Output 'PASS: anonymous patrol, flow, identity, employee, department and account requests return 401.'
if ($AnonymousOnly) { return }
if (!$SessionToken) { $SessionToken = Read-Host 'Test account session' -AsSecureString }
$headers = @{token=[Net.NetworkCredential]::new('', $SessionToken).Password}
$network = Invoke-RestMethod -Headers $headers -Uri "$base/api/patrol" -TimeoutSec 15
if ($network.nodes.Count -ne 34 -or $network.edges.Count -ne 46) { throw 'Incomplete road graph.' }
$length = ($network.edges | Measure-Object -Property lengthMeters -Sum).Sum
if ([Math]::Abs($length - 6623.042158) -gt 0.001) { throw 'Invalid road lengths.' }
$plans = [Uri]::EscapeDataString('{"0":[13,23,24,33,32,31,2,3,39,22],"-1":[13,23,24,33,32,31,31,32,33,24,24,25,26,41,40,22]}')
$report = Invoke-RestMethod -Headers $headers -Uri "$base/api/patrol/coverage?plans=$plans&radius=25&page=1&scope=lost" -TimeoutSec 15
if ($report.covered -ne 100 -or $report.alternate -ne 164 -or $report.lost -ne 79 -or $report.devices.Count -ne 8) { throw 'Invalid coverage.' }
$source = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '../data/flow.json') | ConvertFrom-Json
foreach ($frame in 0..9) {
    $result = Invoke-RestMethod -Headers $headers -Uri "$base/api/flow?frame=$frame" -TimeoutSec 15
    if ($result.frame -ne $frame -or $result.points.Count -ne 728 -or $result.timings.Count -ne 6) { throw 'Invalid flow frame.' }
    for ($i=0; $i -lt 728; $i++) {
        $p = $result.points[$i]
        $s = $source[$i]
        if ($p.id -ne $s.id -or $p.x -ne $s.x -or $p.y -ne $s.y -or $p.z -ne $s.z -or
            $p.u -ne $s.frames[$frame][0] -or $p.v -ne $s.frames[$frame][1] -or $p.w -ne $s.frames[$frame][2]) {
            throw "Frame $frame mismatch at point $i"
        }
    }
}
foreach ($path in '/api/flow','/api/flow?frame=-1','/api/flow?frame=10','/api/flow?frame=1&frame=2','/api/query','/api/devices','/query.sql') {
    $expected = if ($path.StartsWith('/api/flow')) { 400 } else { 404 }
    try {
        Invoke-WebRequest -Headers $headers -UseBasicParsing -Uri "$base$path" -TimeoutSec 10
        throw "Unexpected success at $path"
    } catch [Net.WebException] {
        if ([int]$_.Exception.Response.StatusCode -ne $expected) { throw }
    }
}
Write-Output 'PASS: 7280 vectors, XYZ, invalid frames and retired routes.'
