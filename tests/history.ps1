#requires -Version 5.1
param([Parameter(Mandatory)][Data.SqlClient.SqlConnection]$Connection,
      [Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference='Stop'
$backend=Join-Path $PSScriptRoot '../backend'
. (Join-Path $backend 'history.ps1')
$directory=Join-Path ([IO.Path]::GetTempPath()) ('park-history-test-'+[guid]::NewGuid().ToString('N'))
$journal=Join-Path $directory 'inspection-history.json'
$cmd=$Connection.CreateCommand()
$area=[IO.File]::ReadAllText((Join-Path $backend 'area.sql'))
function Get-PairedSites {
    $cmd.CommandText='DECLARE @xmin int=688,@ymin int=128,@xmax int=689,@ymax int=129,@radius int=25;'+$area
    $buffer=New-Object Text.StringBuilder
    $reader=$cmd.ExecuteReader()
    try { while ($reader.Read()) { [void]$buffer.Append($reader.GetString(0)) } }
    finally { $reader.Dispose() }
    return ($buffer.ToString() | ConvertFrom-Json).targets
}
function New-CheckPayload([string]$Id,[int]$Seconds) {
    $eventId = [guid]::NewGuid().ToString('D')
    return ('{"eventId":"' + $eventId + '","id":"' + $Id + '","seconds":' + $Seconds + '}')
}
function Assert-Rejected([string]$Payload,[int]$Number) {
    try {
        $null=Save-Inspection $Connection $journal $Payload
        throw 'Bad check accepted.'
    } catch {
        $cause=$_.Exception.GetBaseException()
        if ($cause -isnot [Data.SqlClient.SqlException] -or $cause.Number -ne $Number) { throw }
    }
}
function Clear-TestChecks {
    $cmd.CommandText="DELETE dbo.inspection_history WHERE device_id IN (N'TK-513H',N'TK-513L'); EXEC dbo.refresh_inspection_cost;"
    [void]$cmd.ExecuteNonQuery()
}
# Exercise the identical parameterized endpoint at a full 21 records per site.
# The synthetic rows are never written to a journal or returned by a live API.
function Measure-FullHistory {
    $sample=$Connection.CreateCommand()
    $tx=$Connection.BeginTransaction()
    try {
        $sample.Transaction=$tx
        $sample.CommandTimeout=45
        $sample.CommandText=@'
;WITH day_no AS (SELECT 1 AS n UNION ALL SELECT n+1 FROM day_no WHERE n<21)
INSERT dbo.inspection_history(event_id,device_id,checked_at,check_seconds)
SELECT NEWID(),s.device_id,DATEADD(day,d.n,CONVERT(datetime2,'20260101',112)),100+d.n
FROM #patrol_site AS s CROSS JOIN day_no AS d;
SELECT COUNT(*) FROM dbo.inspection_history;
'@
        $total=$sample.ExecuteScalar()
        if ($total -ne 22302) { throw "History fixture expected 22302 rows, got $total." }
        $sample.CommandText='EXEC dbo.refresh_inspection_cost;'
        $build=[Diagnostics.Stopwatch]::StartNew()
        [void]$sample.ExecuteNonQuery()
        $build.Stop()
        $direct=$area.Replace('LEFT JOIN #inspection_cost AS h ON h.device_id=c.id','OUTER APPLY dbo.inspection_estimate(c.id) AS h')
        if ($direct -ceq $area) { throw 'History comparison query missing.' }
        foreach ($item in @{xmin=0;ymin=0;xmax=1000;ymax=540;radius=50}.GetEnumerator()) {
            $sample.Parameters.Add('@'+$item.Key,[Data.SqlDbType]::Int).Value=$item.Value
        }
        $watch=[Diagnostics.Stopwatch]::new()
        $times=@()
        $directTimes=@()
        foreach ($round in -2..21) {
            foreach ($useCache in @(($round % 2 -eq 0),($round % 2 -ne 0))) {
                $sample.CommandText=if ($useCache) { $area } else { $direct }
                $watch.Restart()
                $buffer=New-Object Text.StringBuilder
                $reader=$sample.ExecuteReader()
                try { while ($reader.Read()) { [void]$buffer.Append($reader.GetString(0)) } }
                finally { $reader.Dispose() }
                $json=$buffer.ToString()
                $watch.Stop()
                if ($round -eq -2 -and $useCache) { $reference=$json }
                if ($json -cne $reference) { throw 'Different history responses.' }
                if ($round -gt 0) {
                    if ($useCache) { $times+=$watch.Elapsed.TotalMilliseconds }
                    else { $directTimes+=$watch.Elapsed.TotalMilliseconds }
                }
            }
        }
        $directSorted=$directTimes | Sort-Object
        $targets=($json | ConvertFrom-Json).targets
        if ($targets.Count -ne 1062 -or @($targets | Where-Object {
            $_.historyCount -ne 21 -or $_.serviceSeconds -ne 111
        }).Count) { throw 'Full-map device history mismatch.' }
        $sorted=$times | Sort-Object
        return [ordered]@{
            directMedianMs=$directSorted[10];directP95Ms=$directSorted[19];directMilliseconds=$directTimes
            buildMs=$build.Elapsed.TotalMilliseconds
            devices=$targets.Count;radiusMeters=50;records=$total;perDevice=21
            serviceSeconds=111;warmups=3;milliseconds=$times;medianMs=$sorted[10]
            p95Ms=$sorted[19];bytes=$inspectionUtf8.GetByteCount($json)
        }
    } finally {
        $tx.Rollback()
        $tx.Dispose()
        $sample.Dispose()
    }
}
$empty=$false
try {
    $cmd.CommandText='SELECT COUNT(*) FROM dbo.inspection_history'
    if ($cmd.ExecuteScalar() -ne 0) { throw 'Tests need an isolated, empty history.' }
    $empty=$true
    [void][IO.Directory]::CreateDirectory($directory)
    $initial=Get-PairedSites
    if ($initial.Count -ne 2 -or $initial[0].serviceSeconds -ne 120 -or $null -ne $initial[0].historyCount) {
        throw 'Missing cold-start fallback.'
    }
    $first=New-CheckPayload 'TK-513H' 150
    Write-Host 'History: testing first sample and retry.'
    $saved=Save-Inspection $Connection $journal $first | ConvertFrom-Json
    $replayed=Save-Inspection $Connection $journal $first | ConvertFrom-Json
    if ($saved.serviceSeconds -ne 150 -or $replayed.historyCount -ne 1) { throw 'Retry duplicated a check.' }
    Write-Host 'History: testing invalid samples.'
    Assert-Rejected ($first.Replace('TK-513H','TK-513L')) 51059
    Assert-Rejected (New-CheckPayload 'TK-513H' 0) 51058
    Assert-Rejected (New-CheckPayload 'TK-513H' 86401) 51058
    Assert-Rejected (New-CheckPayload 'NO-SUCH-DEVICE' 180) 51058
    Assert-Rejected '{}' 51058
    Write-Host 'History: checking medians and restore.'
    $even=Save-Inspection $Connection $journal (New-CheckPayload 'TK-513H' 180) | ConvertFrom-Json
    if ($even.serviceSeconds -ne 165) { throw 'Even count median mismatch.' }
    $null=Save-Inspection $Connection $journal (New-CheckPayload 'TK-513H' 3600)
    $pair=Get-PairedSites
    if ($pair[0].historyCount -ne 3 -or $pair[0].serviceSeconds -ne 180 -or
        $pair[1].serviceSeconds -ne 120 -or $null -ne $pair[1].historyCount) {
        throw 'Median incorrect or history leaked between co-located installations.'
    }
    foreach ($seconds in 100..121) {
        $null=Save-Inspection $Connection $journal (New-CheckPayload 'TK-513L' $seconds)
    }
    # A restart recreates the table. Rehydrate from the same snapshot read by the web server.
    Clear-TestChecks
    Restore-InspectionHistory $Connection $journal
    $restored=Get-PairedSites
    $cmd.CommandText='SELECT COUNT(*) FROM dbo.inspection_history'
    $total=$cmd.ExecuteScalar()
    if ($total -ne 25 -or $restored[0].serviceSeconds -ne 180 -or $restored[0].historyCount -ne 3 -or
        $restored[1].historyCount -ne 21 -or $restored[1].serviceSeconds -ne 111) {
        throw 'Recent window or durable journal mismatch.'
    }
    Clear-TestChecks
    $fullMap=Measure-FullHistory
    $cmd.CommandText='SELECT COUNT(*) FROM dbo.inspection_history'
    if ($cmd.ExecuteScalar() -ne 0) { throw 'History fixture leaked past rollback.' }
    Write-Output "PASS: 22302 test rows, area history median $($fullMap.medianMs) ms, P95 $($fullMap.p95Ms) ms."
    $proof=[ordered]@{
        fullMap=$fullMap
        source='isolated SQL Server test inputs, not field observations'
        initial=$initial
        inputs=@{'TK-513H'=@(150,180,3600);'TK-513L'=@(100..121)}
        afterRetry=$replayed
        conflictingEventRejected=$true
        invalidSecondsAndUnknownDeviceRejected=$true
        twoSampleEstimate=$even
        afterOutlier=$pair
        restoredRows=$total
        restored=$restored
    } | ConvertTo-Json -Depth 8
    [IO.File]::WriteAllText((Join-Path $OutDir 'history.json'),$proof,$inspectionUtf8)
    Write-Output 'PASS: history median, retry/conflict, invalid events, same XY isolation, 21-check window and 25-row recovery.'
} catch {
    Write-Host $_.ScriptStackTrace
    throw
} finally {
    if ($empty) { Clear-TestChecks }
    $cmd.Dispose()
    if ([IO.Directory]::Exists($directory)) { [IO.Directory]::Delete($directory,$true) }
}
