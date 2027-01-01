#requires -Version 5.1
param([Parameter(Mandatory)][Data.SqlClient.SqlConnection]$Connection,
      [Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference='Stop'
$cmd=$Connection.CreateCommand()
function Set-PatrolArea([int]$xmin,[int]$ymin,[int]$xmax,[int]$ymax,[int]$radius) {
    $cmd.Parameters['@xmin'].Value=$xmin
    $cmd.Parameters['@ymin'].Value=$ymin
    $cmd.Parameters['@xmax'].Value=$xmax
    $cmd.Parameters['@ymax'].Value=$ymax
    $cmd.Parameters['@radius'].Value=$radius
}
function Read-AreaJson {
    $buffer=New-Object Text.StringBuilder
    $reader=$cmd.ExecuteReader()
    try {
        while ($reader.Read()) { [void]$buffer.Append($reader.GetString(0)) }
    } finally { $reader.Dispose() }
    return $buffer.ToString()
}
# Outside the timed sample, independently recompute all distances from geometry.
# Compare the actual JSON (not just the snapshot) and reject duplicates via the PK.
function Test-AreaDistances([string]$payload,[int]$pairCount) {
    $check=$Connection.CreateCommand()
    try {
        $check.CommandTimeout=30
        foreach ($key in '@xmin','@ymin','@xmax','@ymax','@radius') {
            $check.Parameters.Add($key,[Data.SqlDbType]::Int).Value=$cmd.Parameters[$key].Value
        }
        $check.Parameters.Add('@payload',[Data.SqlDbType]::NVarChar,-1).Value=$payload
        $check.Parameters.Add('@pairCount',[Data.SqlDbType]::Int).Value=$pairCount
        $check.CommandText=@'
SET NOCOUNT ON;
DECLARE @actual TABLE (id nvarchar(64),road int,meters float NOT NULL,PRIMARY KEY(id,road));
INSERT @actual(id,road,meters)
SELECT t.id,r.road,r.meters
FROM OPENJSON(@payload,'$.targets') WITH (id nvarchar(64),roads nvarchar(max) AS JSON) AS t
CROSS APPLY OPENJSON(t.roads) WITH (road int,meters float) AS r;

DECLARE @direct TABLE (id nvarchar(64),road int,meters float NOT NULL,PRIMARY KEY(id,road));
INSERT @direct(id,road,meters)
SELECT s.device_id,CONVERT(int,RIGHT(e.id,3)),e.shape.STDistance(s.geom)
FROM #patrol_site AS s CROSS JOIN dbo.patrol_edge AS e
WHERE s.geom.STX BETWEEN @xmin AND @xmax AND s.geom.STY BETWEEN @ymin AND @ymax
  AND e.shape.STDistance(s.geom)<=@radius;

IF (SELECT COUNT(*) FROM @direct)<>@pairCount
   OR EXISTS (
       SELECT 1 FROM @actual AS a FULL OUTER JOIN @direct AS d ON a.id=d.id AND a.road=d.road
       WHERE a.id IS NULL OR d.id IS NULL OR ABS(a.meters-d.meters)>0.0000001
   )
    THROW 51056,'Direct STDistance and area result disagree.',1;
'@
        [void]$check.ExecuteNonQuery()
        Write-Output "PASS: $pairCount area JSON pairs match direct STDistance by device, road and distance."
    } finally { $check.Dispose() }
}
# One row per device before aggregation, even for several eligible roads.
function Export-ServiceSummary {
    $summary=$Connection.CreateCommand()
    try {
        $summary.CommandText=@'
SELECT c.kind,COUNT(*) AS devices,s.service_seconds AS seconds_each,
       SUM(s.service_seconds) AS total_seconds,COUNT(r.device_id) AS eligible
FROM #patrol_catalog AS c
JOIN #patrol_service AS s ON s.kind=c.kind
LEFT JOIN (SELECT DISTINCT device_id FROM #patrol_distance WHERE meters<=50) AS r
       ON r.device_id=c.id
WHERE c.x BETWEEN 500 AND 700 AND c.y BETWEEN 100 AND 220
GROUP BY c.kind,s.service_seconds
ORDER BY c.kind;
'@
        $table=New-Object Data.DataTable
        $reader=$summary.ExecuteReader()
        try { $table.Load($reader) } finally { $reader.Dispose() }
        $counts=@{'fixed-gas-high'=22;'fixed-gas-low'=25;'flame-thermal'=9}
        if ($table.Rows.Count -ne $counts.Count) { throw 'Unexpected number of service types.' }
        foreach ($row in $table.Rows) {
            $n=$counts[$row.kind]
            if ($row.devices -ne $n -or $row.eligible -ne $n -or
                $row.seconds_each -ne $durations[$row.kind] -or $row.total_seconds -ne ($n*$row.seconds_each)) {
                throw "Invalid service summary for $($row.kind)."
            }
        }
        $table.Rows | Select-Object kind,devices,seconds_each,total_seconds,eligible |
            Export-Csv -NoTypeInformation -Encoding UTF8 (Join-Path $OutDir 'service.csv')
    } finally { $summary.Dispose() }
}
try {
    $cmd.CommandText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/area.sql'))
    $cmd.CommandTimeout=15
    foreach ($key in 'xmin','ymin','xmax','ymax','radius') {
        [void]$cmd.Parameters.Add('@'+$key,[Data.SqlDbType]::Int)
    }

    # Three warmups, then read the entire full-map JSON response 21 times.
    Set-PatrolArea 0 0 1000 540 50
    $watch=[Diagnostics.Stopwatch]::new()
    $utf8=[Text.UTF8Encoding]::new($false)
    $samples=foreach ($round in -2..21) {
        $watch.Restart()
        $json=Read-AreaJson
        $watch.Stop()
        if ($round -eq 0) { $reference=$json }
        if ($round -gt 0) {
            if ($json -cne $reference) { throw 'Unstable area selection.' }
            [pscustomobject]@{run=$round;milliseconds=$watch.Elapsed.TotalMilliseconds;bytes=$utf8.GetByteCount($json)}
        }
    }
    $whole=($json | ConvertFrom-Json).targets
    if ($whole.Count -ne 1062 -or ($whole.id | Sort-Object -Unique).Count -ne 1062) {
        throw 'Incomplete full-map selection or duplicate devices.'
    }
    $durations=@{
        'fixed-gas-low'=120;'fixed-gas-high'=120;'flame-thermal'=180
        'ptz-camera'=180;'sound-light-alarm'=120;'edge-gateway'=240;'weather-station'=240
    }
    $eligible=0
    $pairs=0
    foreach ($device in $whole) {
        if ($null -eq $device.roads -or $null -eq $device.x -or $null -eq $device.y) {
            throw 'Device missing coordinates or candidate array.'
        }
        if (!$durations.ContainsKey($device.kind) -or $device.serviceSeconds -ne $durations[$device.kind]) {
            throw "Invalid or missing service duration for $($device.id)."
        }
        if ($device.roads.Count) { $eligible++ }
        $previous=-1
        foreach ($road in $device.roads) {
            if ($road.meters -lt $previous -or $road.meters -gt 50 -or $road.road -notin (1..46)) {
                throw 'Invalid road candidate or order.'
            }
            $previous=$road.meters
            $pairs++
        }
    }
    if ($eligible -ne 847 -or $pairs -ne 1934) { throw "Area counts changed: $eligible eligible, $pairs pairs." }
    [IO.File]::WriteAllText((Join-Path $OutDir 'area.json'),$json,$utf8)
    $samples | Export-Csv -NoTypeInformation -Encoding UTF8 (Join-Path $OutDir 'area-timing.csv')
    $median=($samples.milliseconds | Sort-Object)[10]
    Write-Output "PASS: area SQL, 1062 devices, 847 eligible, 1934 pairs at 50 m. Median of 21 after 3 warmups: $median ms."

    Test-AreaDistances $json 1934
    Export-ServiceSummary

    # A smaller rectangle: the radius changes eligibility, never selection.
    $expected=@($whole | Where-Object { $_.x -ge 500 -and $_.x -le 700 -and $_.y -ge 100 -and $_.y -le 220 })
    foreach ($case in @(@(10,0,0),@(25,22,22),@(50,56,73),@(100,56,318))) {
        Set-PatrolArea 500 100 700 220 $case[0]
        $zoneJson=Read-AreaJson
        if ($case[0] -eq 50) { Test-AreaDistances $zoneJson 73 }
        $part=($zoneJson | ConvertFrom-Json).targets
        if (($part | Measure-Object -Property serviceSeconds -Sum).Sum -ne 7260) {
            throw 'Area duration must include every selected installation once, regardless of radius.'
        }
        if ($part.Count -ne 56 -or ($part.id -join ',') -cne ($expected.id -join ',') -or
            @($part | Where-Object { $_.roads.Count -gt 0 }).Count -ne $case[1] -or
            ($part | ForEach-Object { $_.roads.Count } | Measure-Object -Sum).Sum -ne $case[2]) {
            throw "Area or radius mismatch at $($case[0]) metres."
        }
    }
    Write-Output 'PASS: 56 devices across 3 types, 7260 service seconds at all four radii.'
    Set-PatrolArea 688 128 689 129 25
    $same=(Read-AreaJson | ConvertFrom-Json).targets
    if (($same.id -join ',') -cne 'TK-513H,TK-513L' -or $same[0].roads[0].road -ne 39 -or
        [Math]::Abs($same[0].roads[0].meters-18.038) -gt 0.000001) {
        throw 'Coincident installations or projected distance mismatch.'
    }
    Set-PatrolArea 0 0 1 1 25
    $empty=Read-AreaJson | ConvertFrom-Json
    if ($null -eq $empty.targets -or $empty.targets.Count -ne 0) { throw 'Expected an empty area array.' }

    # Boundary fixture changes only a connection-local temporary table and rolls back.
    $tx=$Connection.BeginTransaction()
    $fixture=$Connection.CreateCommand()
    try {
        $fixture.Transaction=$tx
        $cmd.Transaction=$tx
        $fixture.CommandText="UPDATE #patrol_catalog SET x=1,y=1 WHERE id='TK-513H'"
        [void]$fixture.ExecuteNonQuery()
        Set-PatrolArea 1 1 1 1 25
        $edge=(Read-AreaJson | ConvertFrom-Json).targets
        if ($edge.Count -ne 1 -or $edge[0].id -cne 'TK-513H') { throw 'Closed rectangle boundary excluded.' }
    } finally {
        $tx.Rollback()
        $cmd.Transaction=$null
        $fixture.Dispose()
        $tx.Dispose()
    }
    foreach ($invalid in @(@(2,0,1,1,25),@(0,2,1,1,25),@(0,0,1001,540,25),@(0,0,1000,541,25),@(0,0,1,1,30))) {
        Set-PatrolArea @invalid
        try {
            $null=Read-AreaJson
            throw 'Invalid area accepted by SQL.'
        } catch [Data.SqlClient.SqlException] {
            if ($_.Exception.Number -ne 51055) { throw }
        }
    }
    Write-Output 'PASS: 56 devices, four radii, coincident sites, empty and inclusive rectangles, invalid limits.'
} finally { $cmd.Dispose() }
