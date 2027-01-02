#requires -Version 5.1
param(
    [Parameter(Mandatory)][System.Data.SqlClient.SqlConnection]$Connection,
    [switch]$CheckCoverage,
    [int]$Port,
    [switch]$NoBrowser,
    [switch]$Portal,
    [int]$SessionSeconds
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$flowSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'flow.sql'))
$sceneSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'scene.sql'))
$areaSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'area.sql'))
$targetsSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'targets.sql'))
$patrolSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'patrol.sql'))
$coverageSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'coverage.sql'))
$devicesSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'devices.sql'))
$scheduleSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'schedule.sql'))
$routeSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'route.sql'))
$entry = if ($Portal) { 'http://127.0.0.1:8081/staff/index.html#desk' } else { 'http://127.0.0.1:5173/staff/index.html?park=1#flow' }
function Get-SpatialAccessStatus([string]$session) {
    if ([string]::IsNullOrWhiteSpace($session)) { return 401 }
    try {
        $identity = Invoke-RestMethod -Uri 'http://127.0.0.1:8081/api/auth/me' -Headers @{ token=$session } -Method Get -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0
        if ($identity.code -eq 200 -and $identity.data.username -and $identity.data.role) { return 200 }
        return 401
    } catch [Net.WebException] {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -in 401,403) { return 401 }
        return 503
    } catch {
        Write-Warning 'Account service unavailable.'
        return 503
    }
}

function Read-SpatialLayer($path, $params, $database) {
    $isDevices = $path -eq '/api/devices'
    $isSchedule = $path -eq '/api/patrol/schedule'
    $isCoverage = $path -eq '/api/patrol/coverage'
    $isArea = $path -eq '/api/patrol/area'
    $isTargets = $path -eq '/api/patrol/targets'
    $isPatrol = $path -eq '/api/patrol'
    $isRoute = $path -eq '/api/route'
    $isFlow = $path -eq '/api/flow'
    $isScene = $path -eq '/api/scene'
    if ($isPatrol -and $params.Count) { throw [FormatException]::new() }
    if ($isRoute) {
        if ($params.Count -ne 2) { throw [FormatException]::new() }
        foreach ($key in 'x','y') {
            $raw = $params[$key]
            $bounds = if ($key -eq 'x') { @(456000,459000) } else { @(3853000,3856000) }
            if ($raw -notmatch '^\d{1,7}(\.\d{1,6})?$') { throw [FormatException]::new() }
            $number = [double]::Parse($raw,[Globalization.CultureInfo]::InvariantCulture)
            if ($number -lt $bounds[0] -or $number -gt $bounds[1]) { throw [FormatException]::new() }
        }
    } elseif ($isScene) {
        if ($params.Count -ne 3 -or $params['frame'] -notmatch '^[0-9]\z' -or
            $params['point'] -notmatch '^[1-9][0-9]{0,2}\z' -or [int]$params['point'] -gt 728 -or
            $params['radius'] -notin '20','50','100') { throw [FormatException]::new() }
    } elseif ($isFlow) {
        $frame = $params['frame']
        $height = $params['height']
        if ($frame -notmatch '^[0-9]\z' -or $params.Count -notin 1,2 -or
            ($params.Count -eq 2 -and $height -notin '13','20','30','44')) {
            throw [FormatException]::new()
        }
    }
    $cmd = $database.CreateCommand()
    $cmd.CommandText = if ($isRoute) { $routeSql } elseif ($isDevices) { $devicesSql } elseif ($isSchedule) { $scheduleSql } elseif ($isCoverage) { $coverageSql } elseif ($isArea) { $areaSql } elseif ($isTargets) { $targetsSql } elseif ($isPatrol) { $patrolSql } else { $flowSql }
    $cmd.CommandTimeout = if ($isRoute) { 20 } else { 15 }
    try {
        if ($isRoute) {
            foreach ($key in 'x','y') {
                $cmd.Parameters.Add('@'+$key,[Data.SqlDbType]::Float).Value = [double]::Parse($params[$key],[Globalization.CultureInfo]::InvariantCulture)
            }
        } elseif ($isScene) {
            $cmd.CommandText = $sceneSql
            $cmd.Parameters.Add('@frame',[Data.SqlDbType]::TinyInt).Value = [int]$params['frame']
            $cmd.Parameters.Add('@point',[Data.SqlDbType]::Int).Value = [int]$params['point']
            $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value = [int]$params['radius']
        } elseif ($isArea) {
            if ($params.Count -ne 5 -or $params['radius'] -notin '10','25','50','100') {
                throw [FormatException]::new()
            }
            foreach ($key in 'xmin','xmax','ymin','ymax') {
                $raw = $params[$key]
                $limit = if ($key.StartsWith('x')) { 1000 } else { 540 }
                if ($raw -notmatch '^[0-9]{1,4}\z' -or [int]$raw -gt $limit) {
                    throw [FormatException]::new()
                }
                $cmd.Parameters.Add('@'+$key,[Data.SqlDbType]::Int).Value = [int]$raw
            }
            if ([int]$params['xmin'] -gt [int]$params['xmax'] -or [int]$params['ymin'] -gt [int]$params['ymax']) {
                throw [FormatException]::new()
            }
            $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value = [int]$params['radius']
        } elseif ($isTargets) {
            $ids = $params['ids']
            $page = $params['page']
            if ($params.Count -ne 2 -or $params['radius'] -notin '10','25','50','100') {
                throw [FormatException]::new()
            }
            $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value = [int]$params['radius']
            $cmd.Parameters.Add('@ids',[Data.SqlDbType]::NVarChar,1024).Value = [DBNull]::Value
            $cmd.Parameters.Add('@page',[Data.SqlDbType]::Int).Value = [DBNull]::Value
            if ($null -ne $page) {
                if ($page -notmatch '^[1-9][0-9]{0,2}\z' -or [int]$page -gt 134) {
                    throw [FormatException]::new()
                }
                $cmd.Parameters['@page'].Value = [int]$page
            } else {
                if (!$ids -or $ids.Length -gt 1024 -or
                    $ids -cnotmatch '^\[\s*"[A-Za-z0-9_-]{1,64}"(?:\s*,\s*"[A-Za-z0-9_-]{1,64}"){0,7}\s*\]\z') {
                    throw [FormatException]::new()
                }
                $cmd.Parameters['@ids'].Value = $ids
            }
        } elseif ($isDevices) {
            $hasRoute = $params.Count -eq 8
            if ($hasRoute -and (!$params['plans'] -or $params['plans'].Length -gt 12000 -or
                $params['plans'] -cnotmatch '^\{[0-9":,\[\]\-]*\}\z' -or
                $params['scope'] -cnotin 'all','gap','ready','covered' -or $params['limit'] -notin '10','25','50','100')) { throw [FormatException]::new() }
            $cmd.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value=$(if ($hasRoute) { $params['plans'] } else { '{}' })
            $cmd.Parameters.Add('@limit',[Data.SqlDbType]::Int).Value=$(if ($hasRoute) { [int]$params['limit'] } else { 25 })
            $cmd.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value=$(if ($hasRoute) { $params['scope'] } else { 'all' })
            if ((!$hasRoute -and $params.Count -ne 5) -or $null -eq $params['keyword'] -or $params['keyword'].Length -gt 80 -or
                $params['keyword'] -match '[\x00-\x1F]' -or $params['radius'] -notin '0','25','50','100','200' -or
                $params['page'] -notmatch '^[1-9][0-9]{0,2}\z' -or [int]$params['page'] -gt 134 -or
                $params['x'] -notmatch '^[0-9]{1,4}\z' -or [int]$params['x'] -gt 1000 -or
                $params['y'] -notmatch '^[0-9]{1,3}\z' -or [int]$params['y'] -gt 540) { throw [FormatException]::new() }
            $cmd.Parameters.Add('@keyword',[Data.SqlDbType]::NVarChar,80).Value=$params['keyword']
            foreach ($key in 'page','radius','x','y') {
                $cmd.Parameters.Add('@'+$key,[Data.SqlDbType]::Int).Value=[int]$params[$key]
            }
        } elseif ($isSchedule) {
            $departure = [datetime]::MinValue
            if ($params.Count -ne 4 -or !$params['legs'] -or $params['legs'].Length -gt 1024 -or
                $params['legs'] -notmatch '^\[[0-9,\[\]]+\]\z' -or $params['speed'] -notin '5','10','15','20' -or
                $params['dwell'] -notmatch '^(?:[0-9]|[1-5][0-9]|60)\z' -or
                ![datetime]::TryParseExact($params['departure'],'yyyy-MM-ddTHH:mm',[cultureinfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$departure) -or
                $departure.Year -lt 2000 -or $departure.Year -gt 2099) { throw [FormatException]::new() }
            $cmd.Parameters.Add('@departure',[Data.SqlDbType]::DateTime2).Value=$departure
            $cmd.Parameters.Add('@speed',[Data.SqlDbType]::Int).Value=[int]$params['speed']
            $cmd.Parameters.Add('@dwell',[Data.SqlDbType]::Int).Value=[int]$params['dwell']
            $cmd.Parameters.Add('@legs',[Data.SqlDbType]::NVarChar,-1).Value=$params['legs']
        } elseif ($isCoverage) {
            $plans = $params['plans']
            if ($params.Count -ne 4 -or !$plans -or $plans.Length -gt 12000 -or
                $plans -cnotmatch '^\{[0-9":,\[\]\-]+\}\z' -or
                $params['scope'] -cnotin 'covered','missed','shared','only','lost' -or
                $params['page'] -notmatch '^(?:[1-9]|[1-9][0-9]|1[0-2][0-9]|13[0-4])\z' -or
                $params['radius'] -notin '10','25','50','100') { throw [FormatException]::new() }
            $cmd.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value = $plans
            $cmd.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value = $params['scope']
            $cmd.Parameters.Add('@page',[Data.SqlDbType]::Int).Value = [int]$params['page']
            $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value = [int]$params['radius']
        } elseif ($isFlow) {
            $cmd.Parameters.Add('@frame',[Data.SqlDbType]::TinyInt).Value = [int]$frame
            $level = $cmd.Parameters.Add('@height',[Data.SqlDbType]::Decimal)
            $level.Precision = 6
            $level.Scale = 2
            $level.Value = if ($null -eq $height) { [DBNull]::Value } else { [decimal]$height }
        }
        $reader = $cmd.ExecuteReader()
        try {
            $json = New-Object Text.StringBuilder
            while ($reader.Read()) { [void]$json.Append($reader.GetString(0)) }
            if (!$json.Length) { throw 'Empty spatial layer.' }
            return $json.ToString()
        } finally { $reader.Dispose() }
    } catch [Data.SqlClient.SqlException] {
        if (($isCoverage -or $isSchedule -or $isDevices -or $isTargets -or $isArea) -and $_.Exception.Number -in 51051,51052,51053,51054,51055,13609) { throw [FormatException]::new() }
        throw
    } finally { $cmd.Dispose() }
}

. (Join-Path $PSScriptRoot 'history.ps1')
$historyPath='/api/patrol/history'
$protectedPaths = @($historyPath,'/api/devices','/api/flow','/api/scene','/api/patrol','/api/patrol/coverage',
                    '/api/patrol/schedule','/api/patrol/targets','/api/patrol/area','/api/route')
$listener = New-Object Net.HttpListener
$baseUrl = "http://localhost:$Port/"
$listener.Prefixes.Add($baseUrl)
$historyLock=$null
$historyDirectory=if ($CheckCoverage) {
    Join-Path ([IO.Path]::GetTempPath()) ('park-history-'+[guid]::NewGuid().ToString('N'))
} else { Join-Path $root '.park-data' }
$historyFile=Join-Path $historyDirectory 'inspection-history.json'
try {
    [void][IO.Directory]::CreateDirectory($historyDirectory)
    $historyLock=[IO.File]::Open($historyFile+'.lock',[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    Restore-InspectionHistory $Connection $historyFile
    $listener.Start()
    Write-Host "Spatial database lab: $baseUrl  Press Q to stop."
    if (-not $NoBrowser) { Start-Process -FilePath $entry }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $pending = $listener.GetContextAsync()
    while ($SessionSeconds -eq 0 -or $clock.Elapsed.TotalSeconds -lt $SessionSeconds) {
        if ($env:PARK_TEST_STOP -and (Test-Path -LiteralPath $env:PARK_TEST_STOP)) { break }
        if (-not [Console]::IsInputRedirected -and [Console]::KeyAvailable) {
            if ([Console]::ReadKey($true).Key -eq 'Q') { break }
        }
        if (-not $pending.Wait(250)) { continue }
        $context = $pending.Result
        $pending = $listener.GetContextAsync()
        $request = $context.Request
        $response = $context.Response
        try {
            if (-not $request.IsLocal -or $request.Url.Host -ne 'localhost') {
                $response.StatusCode = 403
                continue
            }
            $path = $request.Url.AbsolutePath
            $response.Headers['X-Content-Type-Options'] = 'nosniff'
            $response.Headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'"
            $origin = $request.Headers['Origin']
            $trustedOrigin=$origin -in @('http://127.0.0.1:5173','http://localhost:5173','http://127.0.0.1:8081','http://localhost:8081')
            if ($trustedOrigin) {
                $response.Headers['Access-Control-Allow-Origin'] = $origin
                $response.Headers['Vary'] = 'Origin'
                $response.Headers['Access-Control-Allow-Headers'] = 'token, content-type'
                $response.Headers['Access-Control-Allow-Methods'] = if ($path -eq $historyPath) { 'POST' } else { 'GET' }
                if ($request.HttpMethod -eq 'OPTIONS' -and $path -in $protectedPaths) {
                    $response.StatusCode = 204
                    continue
                }
            }
            $response.Headers['Cache-Control'] = 'no-store'
            $method=if ($path -eq $historyPath) { 'POST' } else { 'GET' }
            if ($request.HttpMethod -ne $method) {
                $response.StatusCode = 405
                continue
            }
            if ($path -eq '/') {
                $response.Redirect($entry)
                continue
            }
            if ($path -in $protectedPaths) {
                $access = Get-SpatialAccessStatus $request.Headers['token']
                if ($access -ne 200) {
                    $response.StatusCode = $access
                    continue
                }
                $response.ContentType = 'application/json; charset=utf-8'
                if ($path -eq $historyPath) {
                    if ($origin -and !$trustedOrigin) {
                        $response.StatusCode=403
                        continue
                    }
                    if ($request.QueryString.Count -or $request.ContentType -notmatch '^application/json(?:;|$)' -or
                        $request.ContentLength64 -lt 1 -or $request.ContentLength64 -gt 4096) {
                        throw [FormatException]::new()
                    }
                    $reader=[IO.StreamReader]::new($request.InputStream,$inspectionUtf8,$false)
                    try { $body=$reader.ReadToEnd() } finally { $reader.Dispose() }
                    try {
                        $json=Save-Inspection $Connection $historyFile $body
                    } catch {
                        $cause=$_.Exception.GetBaseException()
                        if ($cause -isnot [Data.SqlClient.SqlException]) { throw }
                        if ($cause.Number -eq 51058) { throw [FormatException]::new() }
                        if ($cause.Number -ne 51059) { throw }
                        $response.StatusCode=409
                        continue
                    }
                } else {
                    $json = Read-SpatialLayer $path $request.QueryString $Connection
                }
                $bytes = [Text.Encoding]::UTF8.GetBytes($json)
            } else {
                $response.StatusCode = 404
                continue
            }
            $response.ContentLength64 = $bytes.Length
            $response.OutputStream.Write($bytes,0,$bytes.Length)
        } catch [FormatException] {
            $response.StatusCode = 400
        } catch [Net.HttpListenerException] {
            Write-Warning 'Browser disconnected.'
        } catch {
            $response.StatusCode = 500
            Write-Warning $_.Exception.Message
        } finally { $response.Close() }
    }
} finally {
    $listener.Close()
    if ($historyLock) { $historyLock.Dispose() }
    if ($CheckCoverage -and [IO.Directory]::Exists($historyDirectory)) {
        [IO.Directory]::Delete($historyDirectory,$true)
    }
}
