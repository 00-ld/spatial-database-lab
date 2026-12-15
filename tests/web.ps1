#requires -Version 5.1
param([ValidateRange(1024,65535)][int]$Port = 8765)
$ErrorActionPreference = 'Stop'
$base = "http://localhost:$Port/api/query"
function Read-Sample([string]$query) {
    Invoke-RestMethod -Uri ($base + '?' + $query) -TimeoutSec 20
}
$near = Read-Sample 'x=458012.818&y=3854827.461&radius=24'
if ($near.total -ne 17 -or $near.points.Count -ne 8 -or $near.nearest.Count -ne 8 -or
    $near.nearest[-1].device_id -ne 'TK-012L' -or $null -eq $near.roads -or $near.roads.Count) {
    throw 'Default sample mismatch, including empty roads or tie order.'
}
$wide = Read-Sample 'x=458012.818&y=3854827.461&radius=100'
$exact = Invoke-RestMethod -Uri "http://localhost:$Port/api/devices?keyword=TK-003L" -TimeoutSec 10
if ($exact[0].device_id -ne 'TK-003L' -or $exact[0].x -ne 458012.818) { throw 'Device lookup mismatch.' }
$emptyLookup = Invoke-RestMethod -Uri "http://localhost:$Port/api/devices?keyword=unknown-test-record" -TimeoutSec 10
if ($emptyLookup.Count) { throw 'Unknown device was matched.' }
$nextPage = Read-Sample 'x=458012.818&y=3854827.461&radius=100&page=2'
$allDevices = @($wide.checklist) + @($nextPage.checklist)
if ($wide.checklist.Count -ne 50 -or $nextPage.checklist.Count -ne 31 -or
    @($allDevices.device_id | Sort-Object -Unique).Count -ne 81 -or !$allDevices[0].indicators) {
    throw 'Incomplete inspection checklist.'
}
$inspection = Read-Sample 'x=458012.818&y=3854827.461&radius=100&mode=inspection'
if ($inspection.total -ne 81 -or $inspection.points.Count -ne 42 -or
    $inspection.checklist.Count -ne 81 -or
    ($inspection.checklist.device_id -join ',') -cne ($allDevices.device_id -join ',')) {
    throw 'Single-response checklist changed membership or order.'
}
$pointsById = @{}
foreach ($point in $inspection.points) {
    if (!$point.group_id -or $pointsById.ContainsKey($point.group_id)) { throw 'Invalid group ID.' }
    $pointsById[$point.group_id] = $point
}
$deviceGroups = @($inspection.checklist | Group-Object group_id)
if ($deviceGroups.Count -ne 42) { throw 'Checklist omitted or changed a group.' }
foreach ($group in $deviceGroups) {
    $point = $pointsById[$group.Name]
    if ($null -eq $point -or $group.Count -ne $point.devices) { throw 'Map and checklist group counts differ.' }
    foreach ($device in $group.Group) {
        if ($device.x -ne $point.x -or $device.y -ne $point.y -or $null -eq $device.height_m) {
            throw 'Map and checklist coordinates differ or installation height missing.'
        }
    }
}
try {
    Read-Sample 'x=458012&y=3854827&radius=24&mode=inspection&page=2'
    throw 'Full inspection mode must not paginate.'
} catch [Net.WebException] {
    if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
}
try {
    Read-Sample 'x=458012&y=3854827&radius=24&page=0'
    throw 'Invalid page accepted.'
} catch [Net.WebException] {
    if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
}
if ($wide.total -ne 81 -or $wide.points.Count -ne 42 -or
    $wide.models -ne 544 -or $wide.roads.Count -ne 4 -or
    [Math]::Round($wide.roads[0].inside_m,2) -ne 58.13) { throw 'Intersection mismatch.' }
$second = Read-Sample 'x=458026.711&y=3854908.125&radius=24'
if ($second.total -ne 6 -or $second.nearest.Count -ne 6) { throw 'Second location mismatch.' }
$large = Read-Sample 'x=458012.818&y=3854827.461&radius=500'
if ($large.total -le 81 -or $large.nearest.Count -ne 8) { throw 'Large response mismatch.' }
$empty = Read-Sample 'x=456000&y=3853000&radius=1'
foreach ($key in 'points','nearest','roads') {
    if ($null -eq $empty.$key -or $empty.$key.Count) { throw "Expected an empty array: $key" }
}
try {
    Read-Sample 'x=458012&y=3854827&radius=-1'
    throw 'Negative radius accepted.'
} catch [Net.WebException] {
    if ([int]$_.Exception.Response.StatusCode -ne 400) { throw }
}
Write-Output 'PASS: equipment lookup, pagination, complete grouped checklist, indicators, nearest, ties, intersections, empty results, invalid parameters.'
