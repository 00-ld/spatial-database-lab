#requires -Version 5.1
# Called by run.ps1 only on an isolated database. Baseline comes from a trusted checkout.
param([Data.SqlClient.SqlConnection]$Connection,[string]$Baseline,[string]$OutDir)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$plans=(& node "$PSScriptRoot/plans.mjs")
if ($LASTEXITCODE -or !$plans) { throw 'Route generation failed.' }
$init=$Connection.CreateCommand()
try {
    # Independent temporary tables: the baseline cannot use the new partial index.
    $init.CommandText=[IO.File]::ReadAllText("$Baseline/sql/15_patrol_distance.sql").Replace('#patrol_','#base_')
    $start=[Diagnostics.Stopwatch]::StartNew()
    [void]$init.ExecuteNonQuery()
    $start.Stop()
    Write-Host "Baseline patrol snapshot ms: $($start.Elapsed.TotalMilliseconds)"
    $init.CommandText='SELECT @@SPID'
    $querySpid=[int]$init.ExecuteScalar()
    $init.CommandText='SELECT @@VERSION'
    Write-Host $init.ExecuteScalar()
} finally { $init.Dispose() }

function New-Query($Name,$Old) {
    $q=$Connection.CreateCommand()
    $q.CommandTimeout=60
    $file=($Name -split '-')[0]
    $folder=if ($Old) { $Baseline } else { $root }
    $q.CommandText=[IO.File]::ReadAllText("$folder/backend/$file.sql")
    if ($Old) { $q.CommandText=$q.CommandText.Replace('#patrol_','#base_') }
    if ($file -eq 'route') {
        $q.Parameters.Add('@x',[Data.SqlDbType]::Float).Value=456319.763
        $q.Parameters.Add('@y',[Data.SqlDbType]::Float).Value=3855078.709
    } elseif ($file -eq 'flow') {
        $q.Parameters.Add('@frame',[Data.SqlDbType]::TinyInt).Value=9
        if (!$Old) {
            $h=$q.Parameters.Add('@height',[Data.SqlDbType]::Decimal)
            $h.Precision=6
            $h.Scale=2
            $h.Value=if ($Name -eq 'flow-layer') { 20 } else { [DBNull]::Value }
        }
    } else {
        $q.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value=$plans
        $q.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value=25
        $q.Parameters.Add('@page',[Data.SqlDbType]::Int).Value=1
        $q.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value='missed'
        if ($file -eq 'devices') {
            $q.Parameters.Add('@keyword',[Data.SqlDbType]::NVarChar,80).Value=''
            $q.Parameters.Add('@limit',[Data.SqlDbType]::Int).Value=25
            $q.Parameters.Add('@x',[Data.SqlDbType]::Int).Value=565
            $q.Parameters.Add('@y',[Data.SqlDbType]::Int).Value=167
            $q.Parameters['@scope'].Value='all'
            if ($Name -eq 'devices-near') {
                $q.Parameters['@plans'].Value='{}'
            } else {
                $q.Parameters['@radius'].Value=0
                if ($Name -eq 'devices-target') { $q.Parameters['@keyword'].Value='IR-TK-411' }
                else { $q.Parameters['@scope'].Value='ready' }
            }
        }
    }
    return $q
}
function Read-Result($Query) {
    $buf=New-Object Text.StringBuilder
    $reader=$Query.ExecuteReader()
    try { while ($reader.Read()) { [void]$buf.Append($reader.GetString(0)) } }
    finally { $reader.Dispose() }
    return $buf.ToString()
}
# Count logical reads in a separate (untimed) repeat. A second connection
# observes only the dedicated query session so that the probe does not count itself.
$observer=New-Object Data.SqlClient.SqlConnection $Connection.ConnectionString
$observer.Open()
$probe=$observer.CreateCommand()
$probe.CommandText='SELECT logical_reads FROM sys.dm_exec_sessions WHERE session_id=@spid'
$probe.Parameters.Add('@spid',[Data.SqlDbType]::Int).Value=$querySpid
$reads=New-Object Collections.ArrayList
try {
$records=New-Object Collections.ArrayList
$watch=New-Object Diagnostics.Stopwatch
$utf8=New-Object Text.UTF8Encoding($false)
foreach ($name in 'route','coverage','devices-near','devices-target','devices-ready','flow','flow-layer') {
    $commands=@((New-Query $name $true),(New-Query $name $false))
    try {
        foreach ($round in -2..21) {
            $order=if ($round % 2) { 1,0 } else { 0,1 }
            foreach ($i in $order) {
                $watch.Restart()
                $json=Read-Result $commands[$i]
                $watch.Stop()
                $label=@('before','after')[$i]
                if (!$json) { throw "Missing $name $label response." }
                if ($round -eq 0) {
                    [IO.File]::WriteAllText("$OutDir/$name-$label.json",$json,$utf8)
                }
                if ($round -gt 0) {
                    [void]$records.Add([pscustomobject]@{
                        scenario=$name; phase=$label; run=$round
                        milliseconds=$watch.Elapsed.TotalMilliseconds
                        bytes=$utf8.GetByteCount($json)
                    })
                }
            }
        }
        foreach ($i in 0,1) {
            $initial=[long]$probe.ExecuteScalar()
            $null=Read-Result $commands[$i]
            $delta=[long]$probe.ExecuteScalar()-$initial
            if ($delta -le 0) { throw "Failed to measure logical reads for $name." }
            [void]$reads.Add([pscustomobject]@{
                scenario=$name; phase=@('before','after')[$i]; logical_reads=$delta
            })
        }
        Write-Host "Measured $name"
    } finally { foreach ($q in $commands) { $q.Dispose() } }
}
$reads | Export-Csv -NoTypeInformation -Encoding UTF8 "$OutDir/spatial-reads.csv"
} finally { $probe.Dispose(); $observer.Dispose() }
$records | Export-Csv -NoTypeInformation -Encoding UTF8 "$OutDir/spatial-timing.csv"
& node "$PSScriptRoot/compare-live.mjs" $OutDir
if ($LASTEXITCODE) { throw 'SQL results disagree.' }

# Sweep the raw network, including isolated nodes. Compare every field and path edge.
$source=[IO.File]::ReadAllText("$root/data/nodes.geojson") | ConvertFrom-Json
$commands=@((New-Query 'route' $true),(New-Query 'route' $false))
try {
    $cases=0
    foreach ($point in $source.features) {
        foreach ($q in $commands) {
            $q.Parameters['@x'].Value=[double]$point.geometry.coordinates[0]
            $q.Parameters['@y'].Value=[double]$point.geometry.coordinates[1]
        }
        if ((Read-Result $commands[0]) -cne (Read-Result $commands[1])) {
            throw "Nearest equipment or path changed at node $cases"
        }
        $cases++
    }
    if ($cases -ne 69) { throw 'Expected 69 route checks.' }
    Write-Host "PASS: $cases route responses identical."
} finally { foreach ($q in $commands) { $q.Dispose() } }
