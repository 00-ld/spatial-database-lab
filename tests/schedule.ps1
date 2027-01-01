param([Parameter(Mandatory)][System.Data.SqlClient.SqlConnection]$Connection)
$ErrorActionPreference='Stop'
$cmd=$Connection.CreateCommand()
try {
    $cmd.CommandTimeout=15
    $cmd.CommandText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/schedule.sql'))
    $cmd.Parameters.Add('@legs',[Data.SqlDbType]::NVarChar,-1).Value='[[13,23],[24,33,32,31],[2,3,39],[22]]'
    $cmd.Parameters.Add('@speed',[Data.SqlDbType]::Int).Value=10
    $cmd.Parameters.Add('@dwell',[Data.SqlDbType]::Int).Value=2
    $cmd.Parameters.Add('@departure',[Data.SqlDbType]::DateTime2).Value=[datetime]::new(2026,12,16,23,50,0)
    $times=$cmd.ExecuteScalar() | ConvertFrom-Json
    if ($times.Count -ne 4 -or $times[0].meters -ne 518 -or $times[0].departure -ne '2026-12-16 23:55:06' -or
        $times[-1].arrival -ne '2026-12-17 00:06:13' -or $times[-1].departure -ne $times[-1].arrival) {throw 'Invalid overnight schedule.'}
    $cmd.Parameters['@dwell'].Value=0
    $times=$cmd.ExecuteScalar() | ConvertFrom-Json
    if ($times[-1].arrival -ne '2026-12-17 00:00:13') {throw 'Unexpected waiting time.'}
    $cmd.Parameters['@legs'].Value='[[13,23,23,13]]'
    $times=$cmd.ExecuteScalar() | ConvertFrom-Json
    if ($times[0].meters -ne 1036 -or $times[0].arrival -ne '2026-12-16 23:56:13') {
        throw 'Repeated road length omitted from the schedule.'
    }
    # A route with required devices can revisit junctions between two stops.
    $cmd.Parameters['@legs'].Value='[['+(('13,' * 91)+'13')+']]'
    if (($cmd.ExecuteScalar() | ConvertFrom-Json)[0].meters -le 0) { throw 'Long detour rejected.' }
    $tooLong='[['+(('13,' * 92)+'13')+']]'
    foreach ($legs in $tooLong,'[]','[[99]]','[[]]','[1]','[[1,"2"]]','[[0]]','[[1.5]]') {
        $cmd.Parameters['@legs'].Value=$legs
        try { $null=$cmd.ExecuteScalar(); throw 'Invalid road accepted.' }
        catch [Data.SqlClient.SqlException] { if ($_.Exception.Number -ne 51052) {throw} }
    }
    Write-Output 'PASS: schedule, overnight rollover, no dwell, invalid and empty legs.'
} finally { $cmd.Dispose() }
