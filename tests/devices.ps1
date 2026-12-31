param([System.Data.SqlClient.SqlConnection]$Connection)
$ErrorActionPreference='Stop'
$cmd=$Connection.CreateCommand()
try {
    $cmd.CommandTimeout=15
    $cmd.CommandText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../backend/devices.sql'))
    $cmd.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value='{}'
    $cmd.Parameters.Add('@limit',[Data.SqlDbType]::Int).Value=25
    $cmd.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value='all'
    $cmd.Parameters.Add('@keyword',[Data.SqlDbType]::NVarChar,80).Value=''
    foreach ($key in 'page','radius','x','y') { $cmd.Parameters.Add('@'+$key,[Data.SqlDbType]::Int).Value=0 }
    function Read-Options {
        $reader=$cmd.ExecuteReader()
        try {
            $json=New-Object Text.StringBuilder
            while ($reader.Read()) { [void]$json.Append($reader.GetString(0)) }
            return ($json.ToString() | ConvertFrom-Json)
        } finally { $reader.Dispose() }
    }
    $cmd.Parameters['@page'].Value=134
    $result=Read-Options
    if ($result.total -ne 1072 -or $result.rows.Count -ne 8) { throw 'Last device page' }
    $cmd.Parameters['@page'].Value=1
    $cmd.Parameters['@keyword'].Value='TANK_005'
    if ((Read-Options).total -ne 3) { throw 'Model filter' }
    $cmd.Parameters['@keyword'].Value='%__%'
    if ((Read-Options).total -ne 0) { throw 'Literal filter' }
    $cmd.Parameters['@keyword'].Value=''
    $cmd.Parameters['@x'].Value=565
    $cmd.Parameters['@y'].Value=167
    $cmd.Parameters['@radius'].Value=25
    $result=Read-Options
    # The bounding square contains 20 sites. Two must be rejected by STDistance.
    if ($result.total -ne 18 -or $result.rows[-1].meters -gt 25) { throw 'Distance filter' }
    foreach ($case in @(@(50,35),@(100,81),@(200,236))) {
        $cmd.Parameters['@radius'].Value=$case[0]
        if ((Read-Options).total -ne $case[1]) { throw 'Incorrect radius count' }
    }
    $cmd.Parameters['@radius'].Value=0
    $cmd.Parameters['@plans'].Value='{"0":[13,23,24,33,32,31,2,3,39,22],"12":[13,23,24,25,37,38,9,9,38,37,25,33,32,31,2,3,39,22]}'
    $cmd.Parameters['@scope'].Value='ready'
    $options=Read-Options
    $first=$options.rows[0]
    if ($options.total -ne 68 -or $options.covered -ne 100 -or $first.stopId -ne 12 -or [Math]::Abs($first.extraMeters-614) -gt 0.001 -or $first.gained -ne 68 -or $first.lost -ne 0 -or $first.currentMeters -le 25 -or $first.afterMeters -gt 25) { throw 'Incorrect device recommendation' }
    $cmd.Parameters['@scope'].Value='gap'
    if ((Read-Options).total -ne 962) { throw 'Invalid gap count' }
    $cmd.Parameters['@scope'].Value='ready'
    $cmd.Parameters['@plans'].Value='{"0":[13,23,24,33,32,31,2,3,39,22]}'
    if ((Read-Options).total -ne 0) { throw 'No candidate expected' }
    $cmd.Parameters['@plans'].Value='{"0":[13,23,24,33,32,31,2,3,39,22],"22":[13,23,24,33,32,31,2,35,21,22],"12":[13,23,24,25,37,38,9,9,38,37,25,33,32,31,2,3,39,22]}'
    $cmd.Parameters['@keyword'].Value='IR-TK-411'
    $target=Read-Options
    $row=$target.rows[0]
    if ($target.total -ne 1 -or $target.covered -ne 100 -or $row.stopId -ne 22 -or
        $row.gained -ne 24 -or $row.lost -ne 8 -or
        [Math]::Round($row.currentMeters,1) -ne 87.9 -or [Math]::Round($row.afterMeters,1) -ne 12.6) {
        throw 'A selective search changed map-wide impact or best stop.'
    }
    foreach ($bad in @('{"0":[1],"0":[2]}','{"0":[1],"-1":[47]}','{"0":[1],"1":[]}','{"0":["1"]}','{"0":[null]}','[[1]]')) {
        $cmd.Parameters['@plans'].Value=$bad
        try { $null=Read-Options;throw 'Malformed route accepted' }
        catch [Data.SqlClient.SqlException] { if ($_.Exception.Number -ne 51053) { throw } }
    }
    $cmd.Parameters['@plans'].Value='{}'
    Write-Output 'PASS: gap count, targeted detour, gained/lost and capacity.'
    $cmd.Parameters['@page'].Value=0
    try { $null=$cmd.ExecuteScalar();throw 'Invalid page accepted' }
    catch [Data.SqlClient.SqlException] { if ($_.Exception.Number -ne 51053) { throw } }
    Write-Output 'PASS: devices, page boundary, model, literal filter, distance and invalid page.'
} finally { $cmd.Dispose() }
