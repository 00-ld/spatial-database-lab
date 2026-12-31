#requires -Version 5.1
param([Parameter(Mandatory)][System.Data.SqlClient.SqlConnection]$Connection)
$ErrorActionPreference = 'Stop'
$statement = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/coverage.sql'))
$routes = '{"0":[13,23,24,33,32,31,2,3,39,22],"-1":[13,23,24,33,32,31,31,32,33,24,24,25,26,41,40,22],"12":[13,23,24,25,37,38,9,9,38,37,25,33,32,31,2,3,39,22]}'
function Read-Coverage([string]$Plans=$routes,[int]$Radius=25,[string]$Scope='missed',[int]$Page=1) {
    $command=$Connection.CreateCommand()
    try {
        $command.CommandText=$statement
        $command.CommandTimeout=15
        $command.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value=$Plans
        $command.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value=$Scope
        $command.Parameters.Add('@page',[Data.SqlDbType]::Int).Value=$Page
        $command.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value=$Radius
        $reader=$command.ExecuteReader()
        try {
            $json=New-Object Text.StringBuilder
            while($reader.Read()){[void]$json.Append($reader.GetString(0))}
            return ($json.ToString() | ConvertFrom-Json)
        } finally { $reader.Dispose() }
    } finally { $command.Dispose() }
}

# Compare the session lookup to the source geometry before checking business results.
$check=$Connection.CreateCommand()
try {
    $check.CommandText=@'
SELECT COUNT(*) FROM #patrol_road r
JOIN dbo.patrol_edge e ON e.id=r.edge_id
WHERE r.road=CONVERT(int,RIGHT(e.id,3))
  AND ABS(r.length_m-e.shape.STLength())<0.000001;
'@
    if ($check.ExecuteScalar() -ne 46) { throw 'Patrol length snapshot mismatch.' }
    $check.CommandText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/patrol.sql'))
    $reader=$check.ExecuteReader()
    try {
        $json=New-Object Text.StringBuilder
        while ($reader.Read()) { [void]$json.Append($reader.GetString(0)) }
        $graph=$json.ToString() | ConvertFrom-Json
    } finally { $reader.Dispose() }
    if ($graph.nodes.Count -ne 34 -or $graph.edges.Count -ne 46 -or
        ($graph.edges | Where-Object { $_.lengthMeters -le 0 -or $_.points.Count -lt 2 })) {
        throw 'Patrol graph did not preserve the full network.'
    }
} finally { $check.Dispose() }

$report=Read-Coverage
if ($report.total -ne 1062 -or $report.outside -ne 10 -or $report.covered -ne 100 -or
    $report.alternate -ne 164 -or $report.lost -ne 79) { throw 'Device count mismatch.' }
if ($report.suggestion.stop -ne 12 -or $report.suggestion.net -ne 68 -or $report.suggestion.dropped -ne 0 -or
    $report.suggestion.extraMeters -ne 614) { throw 'Repeated roads must add mileage, not duplicate devices.' }
$common=Read-Coverage -Scope shared -Page 11
$exclusive=Read-Coverage -Scope only -Page 2
if ($common.devices.Count -ne 5 -or $exclusive.devices.Count -ne 7 -or
    ($common.devices | Where-Object { $_.meters -gt 25 }) -or
    ($exclusive.devices | Where-Object { $_.meters -gt 25 })) { throw 'Shared or exclusive last page mismatch.' }
$pair='{"0":[13,23,24,33,32,31,2,3,39,22],"-1":[13,23,24,33,32,31,31,32,33,24,24,25,26,41,40,22]}'
$pairOnly=Read-Coverage -Plans $pair -Scope only -Page 2
if ($pairOnly.suggestion -or ($pairOnly.devices.id -join ',') -ne ($exclusive.devices.id -join ',')) {
    throw 'Removing candidates changed page membership.'
}
# Preserve the device-ID tie break, even for devices sharing one installation point.
$firstOnly=Read-Coverage -Scope only
$bothPages=@($firstOnly.devices) + @($exclusive.devices)
$ids=@($bothPages | ForEach-Object { $_.id })
$high=[Array]::IndexOf($ids,'TK-479H')
$low=[Array]::IndexOf($ids,'TK-479L')
if (($ids | Sort-Object -Unique).Count -ne 15 -or $high -lt 0 -or $low -le $high -or
    $bothPages[$low].kind -ne 'fixed-gas-low' -or $bothPages[$low].model -ne 'TANK_2048' -or
    $null -eq $bothPages[$low].x -or $null -eq $bothPages[$low].y) {
    throw 'Page order or device metadata changed.'
}
$last=Read-Coverage -Scope lost -Page 10
if ($last.devices.Count -ne 7 -or ($last.devices | Where-Object {$_.meters -lt 25})) { throw 'Invalid differences page.' }
if ((Read-Coverage -Scope covered -Page 13).devices.Count -ne 4) { throw 'Invalid partial page.' }
if ((Read-Coverage -Scope missed -Page 134).devices.Count) { throw 'Expected empty page.' }
foreach ($case in @(@(10,31,42,15),@(25,100,164,79),@(50,277,347,113),@(100,624,720,147))) {
    $r=Read-Coverage -Radius $case[0]
    if ($r.covered -ne $case[1] -or $r.alternate -ne $case[2] -or $r.lost -ne $case[3]) {
        throw 'Current/alternate radius filter error.'
    }
}
$same=Read-Coverage -Plans '{"0":[13,23,13],"-1":[13,23]}' -Scope lost
if ($same.covered -ne $same.alternate -or $same.lost -or $same.devices.Count -or $same.suggestion) { throw 'Road duplication error.' }
if ((Read-Coverage -Plans '{"0":[13,23,13],"-1":[13,23]}' -Scope only).devices.Count) { throw 'Identical route has exclusive devices.' }
foreach ($invalid in @(@{Page=0},@{Page=135},@{Radius=26},@{Scope='bad'},@{Plans='{}'},@{Plans='{"0":[47],"-1":[1]}'},@{Plans='{"0":[1],"0":[1],"-1":[1]}'},@{Plans='{"0":["1"],"-1":[1]}'},@{Plans='{"0":[],"-1":[1]}'})) {
    try {
        $null=Read-Coverage @invalid
        throw 'Invalid parameters were accepted.'
    } catch [Data.SqlClient.SqlException] {
        if ($_.Exception.Number -ne 51051) { throw }
    }
}
Write-Output 'PASS: SQL coverage, comparison, suggested detour, pagination, invalid inputs and repeated roads.'
& (Join-Path $PSScriptRoot 'schedule.ps1') -Connection $Connection

& (Join-Path $PSScriptRoot 'devices.ps1') -Connection $Connection
