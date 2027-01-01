#requires -Version 5.1
param(
    [switch]$Web,
    [switch]$CheckCoverage,
    [string]$BenchmarkBaseline,
    [switch]$Portal,
    [switch]$NoBrowser,
    [ValidateRange(1024,65535)][int]$Port = 8765,
    [ValidateRange(0,86400)][int]$SessionSeconds = 0
)
$ErrorActionPreference = 'Stop'
$instance = 'ParkLab' + [guid]::NewGuid().ToString('N').Substring(0,12)
$outDir = Join-Path $PSScriptRoot 'results'
[void][IO.Directory]::CreateDirectory($outDir)
$connection = $null
$local = (Get-Command SqlLocalDB.exe -CommandType Application).Source
& $local create $instance 15.0
if ($LASTEXITCODE -ne 0) { throw 'LocalDB 2019 creation failed.' }
try {
    $settings = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
    $settings['Data Source'] = "(localdb)\$instance"
    $settings['Integrated Security'] = $true
    $settings['Pooling'] = $false
    $settings['Connect Timeout'] = 30
    $connection = New-Object System.Data.SqlClient.SqlConnection $settings.ConnectionString
    $connection.Open()
    $cmd = $connection.CreateCommand()
    $cmd.CommandTimeout = 90
    # LocalDB instances share a default folder for .mdf files. Use the generated name.
    $cmd.CommandText = "CREATE DATABASE [$instance]"
    [void]$cmd.ExecuteNonQuery()
    $connection.ChangeDatabase($instance)
    $cmd.CommandText = 'SET NOCOUNT ON; SET ARITHABORT ON; SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; SET ANSI_WARNINGS ON; SET CONCAT_NULL_YIELDS_NULL ON; SET NUMERIC_ROUNDABORT OFF;'
    [void]$cmd.ExecuteNonQuery()
    $plans = @('A','B','C','D')
    $planIndex = 0
    $flowPlanIndex = 0
    $orderedIds = @()
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'sql') -Filter '*.sql' | Sort-Object Name) {
        Write-Output $file.Name
        $cmd.Parameters.Clear()
        if ($file.Name -eq '02_import.sql') {
            foreach ($layer in 'models','devices','nodes','edges') {
                $p = $cmd.Parameters.Add("@$layer",[Data.SqlDbType]::NVarChar,-1)
                $p.Value = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "data/$layer.geojson"))
            }
        }
        if ($file.Name -eq '14_patrol.sql') {
            $cmd.Parameters.Add('@patrol',[Data.SqlDbType]::NVarChar,-1).Value =
                [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'data/patrol.json'))
        }
        if ($file.Name -eq '12_flow.sql') {
            $flowJson = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'data/flow.json'))
        }
        $isPlan = $file.Name -in '06_before.sql','08_after.sql'
        if ($isPlan) {
            $cmd.CommandText = 'SET STATISTICS XML ON'
            [void]$cmd.ExecuteNonQuery()
        }
        $resultIndex = 0
        foreach ($batch in ([IO.File]::ReadAllText($file.FullName) -split '(?im)^\s*GO\s*$')) {
            if (-not $batch.Trim()) { continue }
            if ($file.Name -eq '12_flow.sql') {
                $cmd.Parameters.Clear()
                if ($batch.Contains('@flow')) {
                    $cmd.Parameters.Add('@flow',[Data.SqlDbType]::NVarChar,-1).Value = $flowJson
                }
            }
            $isFlowPlan = $batch.Contains('-- FLOW_PLAN')
            if ($isFlowPlan) {
                $cmd.CommandText = 'SET STATISTICS XML ON'
                [void]$cmd.ExecuteNonQuery()
            }
            $cmd.CommandText = $batch
            $results = New-Object Data.DataSet
            $adapter = New-Object Data.SqlClient.SqlDataAdapter $cmd
            $elapsed=[Diagnostics.Stopwatch]::StartNew()
            try { [void]$adapter.Fill($results) } finally { $elapsed.Stop(); $adapter.Dispose() }
            if ($BenchmarkBaseline -and $file.Name -in '15_patrol_distance.sql','16_access.sql') {
                Write-Host "$($file.Name) snapshot ms: $($elapsed.Elapsed.TotalMilliseconds)"
            }
            if ($isFlowPlan) {
                $cmd.CommandText = 'SET STATISTICS XML OFF'
                [void]$cmd.ExecuteNonQuery()
            }
            foreach ($table in $results.Tables) {
                if ($isFlowPlan) {
                    $plan = [string]$table.Rows[0][0]
                    if ($plan -match 'ShowPlanXML' -and $plan -match 'flow_point') {
                        $flowPlanIndex++
                        [IO.File]::WriteAllText((Join-Path $outDir "flow-$flowPlanIndex.sqlplan"),$plan,[Text.Encoding]::Unicode)
                    }
                    continue
                }
                if ($isPlan -and $table.Columns.Count -eq 1 -and $table.Rows.Count -and ([string]$table.Rows[0][0]) -match 'ShowPlanXML') {
                    $planName = $plans[$planIndex++]
                    [IO.File]::WriteAllText((Join-Path $outDir "$planName.sqlplan"),[string]$table.Rows[0][0],[Text.Encoding]::Unicode)
                    continue
                }
                $resultIndex++
                $target = Join-Path $outDir "$($file.BaseName)_$resultIndex.csv"
                if ($table.Rows.Count) {
                    $table.Rows | Export-Csv -LiteralPath $target -NoTypeInformation -Encoding UTF8
                } else {
                    [IO.File]::WriteAllText($target,($table.Columns.ColumnName -join ','))
                }
                if ($isPlan) { $orderedIds += (($table.Rows | ForEach-Object { $_.device_id }) -join '|') }
            }
        }
        if ($isPlan) {
            $cmd.CommandText = 'SET STATISTICS XML OFF'
            [void]$cmd.ExecuteNonQuery()
        }
    }
    if ($orderedIds.Count -ne 4 -or ($orderedIds | Select-Object -Unique).Count -ne 1 -or
        $orderedIds[0] -ne 'TK-003L|TK-003H|IR-TK-003|EQ-001L|EQ-002L|EQ-002H|IR-EQ-002|TK-012L' -or $planIndex -ne 4) {
        throw 'Unexpected ordered IDs or missing plans.'
    }
    if ($flowPlanIndex -ne 6) { throw "Expected 6 flow plans, got $flowPlanIndex." }
    Write-Output 'PASS: six flow plans, four plans, identical ordered IDs, SQL assertions.'
    if ($CheckCoverage) {
        & (Join-Path $PSScriptRoot 'tests/coverage.ps1') -Connection $connection
        & (Join-Path $PSScriptRoot 'tests/area.ps1') -Connection $connection -OutDir $outDir
        & (Join-Path $PSScriptRoot 'tests/history.ps1') -Connection $connection -OutDir $outDir
        & (Join-Path $PSScriptRoot 'tests/targets.ps1') -Connection $connection -OutDir $outDir
    }
    if ($BenchmarkBaseline) {
        & (Join-Path $PSScriptRoot 'tests/measure.ps1') -Connection $connection -Baseline $BenchmarkBaseline -OutDir $outDir
    }
    if ($Web) {
        & (Join-Path $PSScriptRoot 'backend/server.ps1') -Connection $connection -CheckCoverage:$CheckCoverage -Port $Port -Portal:$Portal -NoBrowser:$NoBrowser -SessionSeconds $SessionSeconds
    }
} finally {
    try {
        if ($connection -and $connection.State -eq 'Open') {
            $connection.ChangeDatabase('master')
            $cleanup = $connection.CreateCommand()
            $cleanup.CommandTimeout = 30
            $cleanup.CommandText = "IF DB_ID(N'$instance') IS NOT NULL DROP DATABASE [$instance]"
            [void]$cleanup.ExecuteNonQuery()
        }
    } finally {
        if ($connection) { $connection.Dispose() }
        & $local stop $instance
        if ($LASTEXITCODE -ne 0) { throw "Cannot stop isolated instance $instance" }
        & $local delete $instance
        if ($LASTEXITCODE -ne 0) { throw "Cannot remove isolated instance $instance" }
    }
}
