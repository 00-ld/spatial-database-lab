#requires -Version 5.1
param([Parameter(Mandatory)][Data.SqlClient.SqlConnection]$Connection,
      [Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference='Stop'
$cmd=$Connection.CreateCommand()
function Read-TargetsJson {
    $buffer=New-Object Text.StringBuilder
    $reader=$cmd.ExecuteReader()
    try {
        while ($reader.Read()) { [void]$buffer.Append($reader.GetString(0)) }
    } finally { $reader.Dispose() }
    return $buffer.ToString()
}

try {
    $cmd.CommandText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/targets.sql'))
    $cmd.CommandTimeout=15
    $cmd.Parameters.Add('@ids',[Data.SqlDbType]::NVarChar,1024).Value='["IR-TK-411","TK-513L","TK-005L"]'
    $cmd.Parameters.Add('@page',[Data.SqlDbType]::Int).Value=[DBNull]::Value
    $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value=25

    # Time the parameterized command through the last JSON chunk, before parsing.
    $watch=[Diagnostics.Stopwatch]::new()
    $utf8=[Text.UTF8Encoding]::new($false)
    $samples=foreach ($round in -2..21) {
        $watch.Restart()
        $json=Read-TargetsJson
        $watch.Stop()
        if ($round -eq 0) { $reference=$json }
        if ($round -gt 0) {
            if ($json -cne $reference) { throw 'Unstable candidate list.' }
            [pscustomobject]@{run=$round;milliseconds=$watch.Elapsed.TotalMilliseconds;bytes=$utf8.GetByteCount($json)}
        }
    }
    $targets=($json | ConvertFrom-Json).targets
    if (($targets.id -join ',') -cne 'IR-TK-411,TK-513L,TK-005L') { throw 'Device selection order changed.' }
    $expectedRoads=35,39,20
    $expectedMeters=12.618,18.038,20.738
    for ($i=0;$i -lt 3;$i++) {
        $roads=$targets[$i].roads
        if ($roads.Count -ne 1 -or $roads[0].road -ne $expectedRoads[$i] -or
            [Math]::Abs($roads[0].meters-$expectedMeters[$i]) -gt 0.000001) {
            throw "Unexpected road or distance at selection $i."
        }
    }
    [IO.File]::WriteAllText((Join-Path $OutDir 'targets.json'),$json,$utf8)
    $samples | Export-Csv -NoTypeInformation -Encoding UTF8 (Join-Path $OutDir 'targets-timing.csv')
    $median=($samples.milliseconds | Sort-Object)[10]
    Write-Output "PASS: 3 target devices on roads 35,39,20. Median of 21 commands after 3 warmups: $median ms."

    $cmd.Parameters['@ids'].Value='["tk-113h","TK-113L","PTZ-03","MISSING","IR-TK-329","TK-394L","TK-334L","TK-005L"]'
    $all=(Read-TargetsJson | ConvertFrom-Json).targets
    if ($all.Count -ne 8 -or $all[0].id -cne 'TK-113H' -or $all[0].kind -eq $all[1].kind -or
        $all[0].x -ne $all[1].x -or $all[0].y -ne $all[1].y -or
        ($all[0].roads.road -join ',') -ne '3,4,39' -or ($all[1].roads.road -join ',') -ne '3,4,39') {
        throw 'Coincident devices or alternative road choices were lost.'
    }
    if (!$all[2].kind -or $null -ne $all[2].x -or $all[3].kind -or $null -eq $all[4].x -or
        ($all[2..5] | Where-Object { $null -eq $_.roads -or $_.roads.Count -ne 0 }) -or
        $all[6].roads.road -notcontains 45) { throw 'Unknown, outside-map or radius classification changed.' }
    $cmd.Parameters['@radius'].Value=50
    $wider=(Read-TargetsJson | ConvertFrom-Json).targets
    if ($wider[4].roads.road -notcontains 22 -or $wider[5].roads.road -notcontains 28) {
        throw 'Increasing the radius did not restore eligible roads.'
    }
    $cmd.Parameters['@radius'].Value=100
    $wide=(Read-TargetsJson | ConvertFrom-Json).targets
    if ($wide[7].roads.Count -ne 6) { throw 'Incomplete 100 m response.' }

    # Isolate the equality case in the connection-local snapshot. No source row is changed.
    $cmd.Parameters['@ids'].Value='["IR-TK-411"]'
    $cmd.Parameters['@radius'].Value=25
    $tx=$Connection.BeginTransaction()
    $fixture=$Connection.CreateCommand()
    try {
        $fixture.Transaction=$tx
        $cmd.Transaction=$tx
        $fixture.CommandText="UPDATE #patrol_distance SET meters=CASE road WHEN 35 THEN 25.0 ELSE 25.0001 END WHERE device_id='IR-TK-411' AND road IN (35,20)"
        [void]$fixture.ExecuteNonQuery()
        $edge=(Read-TargetsJson | ConvertFrom-Json).targets[0].roads
        if ($edge.Count -ne 1 -or $edge[0].road -ne 35 -or $edge[0].meters -ne 25) {
            throw 'Inclusive or unrounded radius boundary changed.'
        }
    } finally {
        $tx.Rollback()
        $cmd.Transaction=$null
        $tx.Dispose()
        $fixture.Dispose()
    }
    foreach ($invalid in '[]','{}','[null]','[""]','[7]','["TK-005L","tk-005l"]','["x y"]','["a","b","c","d","e","f","g","h","i"]') {
        $cmd.Parameters['@ids'].Value=$invalid
        try {
            $null=Read-TargetsJson
            throw 'Invalid required device input accepted.'
        } catch [Data.SqlClient.SqlException] {
            if ($_.Exception.Number -ne 51054) { throw }
        }
    }
    $cmd.Parameters['@ids'].Value=[DBNull]::Value
    $cmd.Parameters['@page'].Value=1
    foreach ($case in @(@(10,102),@(25,448),@(50,847),@(100,1062))) {
        $cmd.Parameters['@radius'].Value=$case[0]
        $page=Read-TargetsJson | ConvertFrom-Json
        if ($page.total -ne $case[1] -or $page.rows.Count -ne 8 -or ($page.rows.id | Sort-Object -Unique).Count -ne 8) {
            throw 'Invalid target directory or duplicate sites.'
        }
    }
    $cmd.Parameters['@radius'].Value=25
    $cmd.Parameters['@page'].Value=56
    $last=Read-TargetsJson | ConvertFrom-Json
    if ($last.rows.Count -ne 8 -or $last.rows[-1].id -ne 'TK-524L') { throw 'Unexpected final directory page.' }
    $cmd.Parameters['@page'].Value=57
    $empty=Read-TargetsJson | ConvertFrom-Json
    if ($empty.total -ne 448 -or $null -eq $empty.rows -or $empty.rows.Count) { throw 'Empty page regression.' }
    Write-Output 'PASS: target directory, all radii, exact boundary, duplicate and coincident IDs, off-map and unreachable sites.'
} finally { $cmd.Dispose() }
