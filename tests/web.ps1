#requires -Version 5.1
param([ValidateRange(1024,65535)][int]$Port = 8765, [switch]$AnonymousOnly, [Security.SecureString]$SessionToken)
$ErrorActionPreference = 'Stop'
$base = "http://localhost:$Port"
$protected = @(
    "$base/api/flow?frame=9",
    "$base/api/scene?frame=9&point=638&radius=50",
    "$base/api/flow?frame=9&height=20",
    "$base/api/devices",
    "$base/api/patrol",
    "$base/api/patrol/targets?radius=25&page=1",
    "$base/api/patrol/area?xmin=0&ymin=0&xmax=1000&ymax=540&radius=25",
    "$base/api/patrol/schedule",
    "$base/api/patrol/coverage",
    "$base/api/route?x=456319.763&y=3855078.709",
    'http://127.0.0.1:8081/api/samples/devices',
    'http://127.0.0.1:8081/api/samples/flow',
    'http://127.0.0.1:8081/api/auth/me',
    'http://127.0.0.1:8081/api/employee/page',
    'http://127.0.0.1:8081/api/employee/departments',
    'http://127.0.0.1:8081/api/auth/accounts'
)
foreach ($endpoint in $protected) {
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $endpoint -TimeoutSec 10 | Out-Null
        throw "Anonymous access unexpectedly succeeded at $endpoint"
    } catch { if (!$_.Exception.Response) { throw }
        if ([int]$_.Exception.Response.StatusCode -ne 401) { throw }
    }
}
Write-Output 'PASS: anonymous patrol, route, flow, identity, employee, department and account requests return 401.'
if ($AnonymousOnly) { return }
if (!$SessionToken) { $SessionToken = Read-Host 'Test account session' -AsSecureString }
$headers = @{token=[Net.NetworkCredential]::new('', $SessionToken).Password}
$scene = Invoke-RestMethod -Headers $headers -Uri "$base/api/scene?frame=9&point=638&radius=50" -TimeoutSec 15
if ($scene.points.Count -ne 728 -or $scene.devices.Count -ne 1062 -or $scene.nearby.Count -ne 8 -or
    $scene.planarCount -ne 13 -or $scene.nearby[0].id -ne 'TK-070L' -or
    [Math]::Abs($scene.nearby[0].distance-36.26689675) -gt 0.00001) { throw 'Incorrect XYZ neighborhood.' }
$empty = Invoke-RestMethod -Headers $headers -Uri "$base/api/scene?frame=0&point=728&radius=20" -TimeoutSec 15
if ($empty.nearby -isnot [array] -or $empty.nearby.Count -ne 0 -or $empty.frame -ne 0) {throw 'Incorrect empty XYZ neighborhood.'}
foreach ($bad in 'frame=9&point=0&radius=50','frame=0&point=729&radius=20','frame=10&point=1&radius=50',
        'frame=1&point=1&radius=30','frame=1&point=1','frame=1&point=1&radius=50&extra=x') {
    try {
        Invoke-WebRequest -Headers $headers -UseBasicParsing -Uri "$base/api/scene?$bad" -TimeoutSec 10 | Out-Null
        throw 'Invalid XYZ query accepted.'
    } catch { if (!$_.Exception.Response) { throw }
        if ([int]$_.Exception.Response.StatusCode -ne 400) {throw}
    }
}
Write-Output 'PASS: XYZ sphere, 13 planar vs 8 spatial, nearest TK-070L, empty and invalid queries.'
$route = Invoke-RestMethod -Headers $headers -Uri "$base/api/route?x=456319.763&y=3855078.709" -TimeoutSec 25
if (!$route.device.device_id -or $route.device.start_access_m -gt 200 -or
    $route.device.device_access_m -gt 200 -or $route.path.Count -eq 0) {
    throw 'Route query omitted its reachable device, bounded access distances or path.'
}
$edgeSource = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '../data/edges.geojson') | ConvertFrom-Json).features
$edgeById = @{}; foreach ($edge in $edgeSource) { $edgeById[$edge.properties.id] = $edge.properties }
$pathLength = 0.0; $expectedNode = $route.device.start_node
foreach ($step in $route.path) {
    if ($step.from_node -cne $expectedNode -or !$edgeById.ContainsKey($step.edge_id)) {
        throw 'Route path is disconnected or references a missing road edge.'
    }
    $pathLength += [double]$edgeById[$step.edge_id].length_m
    $expectedNode = $step.to_node
}
if ($expectedNode -cne $route.device.target_node -or
    [Math]::Abs($pathLength - $route.device.road_distance_m) -gt 0.01 -or
    [Math]::Abs($route.device.total_distance_m - ($pathLength + $route.device.start_access_m + $route.device.device_access_m)) -gt 0.01) {
    throw 'Route edge sequence or reported distance is inconsistent.'
}
try {
    Invoke-WebRequest -Headers $headers -UseBasicParsing -Uri "$base/api/route?x=9999999&y=3855078.709" -TimeoutSec 10 | Out-Null
    throw 'Invalid route coordinate accepted.'
} catch { if (!$_.Exception.Response) { throw }
    if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
}
$routeOptions = Invoke-WebRequest -UseBasicParsing -Method Options -Uri "$base/api/route?x=1&y=1" -Headers @{Origin='http://localhost:5173';'Access-Control-Request-Method'='GET'} -TimeoutSec 10
if ([int]$routeOptions.StatusCode -ne 204) { throw 'Route CORS preflight failed.' }
Write-Output "PASS: nearest reachable device $($route.device.device_id), $($route.path.Count) connected roads, distances and route validation."
$network = Invoke-RestMethod -Headers $headers -Uri "$base/api/patrol" -TimeoutSec 15
if ($network.nodes.Count -ne 34 -or $network.edges.Count -ne 46) { throw 'Incomplete road graph.' }
$length = ($network.edges | Measure-Object -Property lengthMeters -Sum).Sum
if ([Math]::Abs($length - 6623.042158) -gt 0.001) { throw 'Invalid road lengths.' }
$plans = [Uri]::EscapeDataString('{"0":[13,23,24,33,32,31,2,3,39,22],"-1":[13,23,24,33,32,31,31,32,33,24,24,25,26,41,40,22]}')
$report = Invoke-RestMethod -Headers $headers -Uri "$base/api/patrol/coverage?plans=$plans&radius=25&page=1&scope=lost" -TimeoutSec 15
if ($report.covered -ne 100 -or $report.alternate -ne 164 -or $report.lost -ne 79 -or $report.devices.Count -ne 8) { throw 'Invalid coverage.' }
foreach ($scope in 'only','shared') {
    $pageNumber = if ($scope -eq 'only') { 2 } else { 11 }
    $expectedRows = if ($scope -eq 'only') { 7 } else { 5 }
    $part = Invoke-RestMethod -Headers $headers -Uri "$base/api/patrol/coverage?plans=$plans&radius=25&page=$pageNumber&scope=$scope" -TimeoutSec 15
    if ($part.devices.Count -ne $expectedRows) { throw "Invalid coverage page for $scope." }
}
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
    foreach ($height in 13,20,30,44) {
        $slice = Invoke-RestMethod -Headers $headers -Uri "$base/api/flow?frame=$frame&height=$height" -TimeoutSec 15
        if ($slice.frame -ne $frame -or $slice.points.Count -ne 182) { throw 'Invalid flow slice.' }
        $expected = @($result.points | Where-Object { $_.z -eq $height })
        if ($expected.Count -ne 182) { throw 'Unexpected full-frame layer size.' }
        for ($i=0; $i -lt 182; $i++) {
            $p = $slice.points[$i]
            $s = $expected[$i]
            if ($p.id -ne $s.id -or $p.x -ne $s.x -or $p.y -ne $s.y -or $p.z -ne $s.z -or
                $p.u -ne $s.u -or $p.v -ne $s.v -or $p.w -ne $s.w) {
                throw "Frame $frame, height $height mismatch at point $i"
            }
        }
    }
}
$devices = Invoke-RestMethod -Headers $headers -Uri "$base/api/devices?keyword=TANK_005&radius=0&x=0&y=0&page=1" -TimeoutSec 15
if ($devices.total -ne 3 -or $devices.rows.Count -ne 3) { throw 'Device query regression.' }
foreach ($path in '/api/flow','/api/flow?frame=-1','/api/flow?frame=10','/api/flow?frame=1&frame=2',
    '/api/flow?height=20','/api/flow?frame=9&height=','/api/flow?frame=9&height=21',
    '/api/flow?frame=0&height=0','/api/flow?frame=1&height=13&height=44','/api/flow?frame=2&other=20',
    '/api/query','/api/devices','/query.sql') {
    $expected = if ($path.StartsWith('/api/flow') -or $path -eq '/api/devices') { 400 } else { 404 }
    try {
        Invoke-WebRequest -Headers $headers -UseBasicParsing -Uri "$base$path" -TimeoutSec 10
        throw "Unexpected success at $path"
    } catch { if (!$_.Exception.Response) { throw }
        if ([int]$_.Exception.Response.StatusCode -ne $expected) { throw }
    }
}
Write-Output 'PASS: 7280 vectors, 40 height slices, XYZ, device search, missing parameters, invalid frames and retired routes.'

$ids=[Uri]::EscapeDataString('["IR-TK-411","TK-513L","TK-005L"]')
$api="$base/api/patrol/targets"
$choices=Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri "${api}?radius=25&ids=$ids"
if (($choices.targets.id -join ',') -ne 'IR-TK-411,TK-513L,TK-005L' -or
    ($choices.targets.roads.road -join ',') -ne '35,39,20') { throw 'Incorrect target road selection.' }
$directory=Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri "${api}?radius=25&page=1"
if ($directory.total -ne 448 -or $directory.rows.Count -ne 8) { throw 'Target directory mismatch.' }
$duplicate=[Uri]::EscapeDataString('["tk-005l","TK-005L"]')
foreach ($parameters in 'radius=25&page=0','radius=25&ids=%5B%5D',"radius=25&ids=$duplicate",
    "radius=25&page=1&ids=$ids","radius=30&ids=$ids",'radius=25&page=1&page=2') {
    try {
        $null=Invoke-WebRequest -UseBasicParsing -Headers $headers -TimeoutSec 10 -Uri "${api}?$parameters"
        throw 'Invalid target selection accepted.'
    } catch { if (!$_.Exception.Response) { throw }
        if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
    }
}
Write-Output 'PASS: target directory, candidate roads and invalid selections.'

$api="$base/api/patrol/area"
$zone=Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri "${api}?xmin=500&ymin=100&xmax=700&ymax=220&radius=25"
if ($zone.targets.Count -ne 56 -or ($zone.targets.id | Sort-Object -Unique).Count -ne 56 -or
    @($zone.targets | Where-Object { $_.roads.Count -gt 0 }).Count -ne 22) {
    throw 'Area API lost eligible or unreachable devices.'
}
if (($zone.targets | Measure-Object -Property serviceSeconds -Sum).Sum -ne 7260 -or
    ($zone.targets | Where-Object { $_.roads.Count } | Measure-Object -Property serviceSeconds -Sum).Sum -ne 2880) {
    throw 'Area API lost service time or counted an installation multiple times.'
}
Write-Output 'PASS: area API, 7260 service seconds selected and 2880 eligible at 25 m.'
$park=Invoke-RestMethod -Headers $headers -TimeoutSec 15 -Uri "${api}?xmin=0&ymin=0&xmax=1000&ymax=540&radius=100"
if ($park.targets.Count -ne 1062 -or @($park.targets | Where-Object { !$_.roads.Count }).Count) {
    throw 'Full map API truncated the response or lost road candidates.'
}
foreach ($parameters in 'xmin=-1&ymin=0&xmax=1&ymax=1&radius=25','xmin=0&ymin=0&xmax=1001&ymax=540&radius=25',
    'xmin=0&ymin=0&xmax=1&ymax=541&radius=25','xmin=5&ymin=0&xmax=1&ymax=1&radius=25',
    'xmin=0&ymin=2&xmax=1&ymax=1&radius=25','xmin=0&ymin=0&xmax=1&ymax=1&radius=30',
    'xmin=0.1&ymin=0&xmax=1&ymax=1&radius=25','xmin=0&xmin=0&ymin=0&xmax=1&ymax=1&radius=25',
    'xmin=0&ymin=0&xmax=1&radius=25','xmin=0&ymin=0&xmax=1&ymax=1&radius=25&other=0') {
    try {
        $null=Invoke-WebRequest -UseBasicParsing -Headers $headers -TimeoutSec 10 -Uri "${api}?$parameters"
        throw 'Invalid area selection accepted.'
    } catch { if (!$_.Exception.Response) { throw }
        if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
    }
}
Write-Output 'PASS: area API, 56-device selection, full map, invalid bounds and duplicates.'
