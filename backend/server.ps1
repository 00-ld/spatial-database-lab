#requires -Version 5.1
param(
    [Parameter(Mandatory)][System.Data.SqlClient.SqlConnection]$Connection,
    [int]$Port,
    [switch]$NoBrowser,
    [switch]$Portal,
    [int]$SessionSeconds
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$flowSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'flow.sql'))
$patrolSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'patrol.sql'))
$coverageSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'coverage.sql'))
$entry = if ($Portal) { 'http://127.0.0.1:8081/staff/index.html#flow' } else { 'http://127.0.0.1:5173/staff/index.html?park=1#flow' }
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
    $isCoverage = $path -eq '/api/patrol/coverage'
    $isPatrol = $path -eq '/api/patrol'
    $frame = $params['frame']
    if ($isPatrol -and $params.Count) { throw [FormatException]::new() }
    if (!$isCoverage -and !$isPatrol -and ($params.Count -ne 1 -or $frame -notmatch '^[0-9]\z')) { throw [FormatException]::new() }
    $cmd = $database.CreateCommand()
    $cmd.CommandText = if ($isCoverage) { $coverageSql } elseif ($isPatrol) { $patrolSql } else { $flowSql }
    $cmd.CommandTimeout = 15
    try {
        if ($isCoverage) {
            $plans = $params['plans']
            if ($params.Count -ne 4 -or !$plans -or $plans.Length -gt 12000 -or
                $plans -cnotmatch '^\{[0-9":,\[\]\-]+\}\z' -or
                $params['scope'] -cnotin 'covered','missed','lost' -or
                $params['page'] -notmatch '^(?:[1-9]|[1-9][0-9]|1[0-2][0-9]|13[0-4])\z' -or
                $params['radius'] -notin '10','25','50','100') { throw [FormatException]::new() }
            $cmd.Parameters.Add('@plans',[Data.SqlDbType]::NVarChar,-1).Value = $plans
            $cmd.Parameters.Add('@scope',[Data.SqlDbType]::VarChar,8).Value = $params['scope']
            $cmd.Parameters.Add('@page',[Data.SqlDbType]::Int).Value = [int]$params['page']
            $cmd.Parameters.Add('@radius',[Data.SqlDbType]::Int).Value = [int]$params['radius']
        } elseif (!$isPatrol) { $cmd.Parameters.Add('@frame',[Data.SqlDbType]::TinyInt).Value = [int]$frame }
        $reader = $cmd.ExecuteReader()
        try {
            $json = New-Object Text.StringBuilder
            while ($reader.Read()) { [void]$json.Append($reader.GetString(0)) }
            if (!$json.Length) { throw 'Empty spatial layer.' }
            return $json.ToString()
        } finally { $reader.Dispose() }
    } catch [Data.SqlClient.SqlException] {
        if ($isCoverage -and $_.Exception.Number -in 51051,13609) { throw [FormatException]::new() }
        throw
    } finally { $cmd.Dispose() }
}

$listener = New-Object Net.HttpListener
$baseUrl = "http://localhost:$Port/"
$listener.Prefixes.Add($baseUrl)
try {
    $listener.Start()
    Write-Host "Spatial database lab: $baseUrl  Press Q to stop."
    if (-not $NoBrowser) { Start-Process -FilePath $entry }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $pending = $listener.GetContextAsync()
    while ($SessionSeconds -eq 0 -or $clock.Elapsed.TotalSeconds -lt $SessionSeconds) {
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
            if ($origin -in @('http://127.0.0.1:5173','http://localhost:5173','http://127.0.0.1:8081','http://localhost:8081')) {
                $response.Headers['Access-Control-Allow-Origin'] = $origin
                $response.Headers['Vary'] = 'Origin'
                $response.Headers['Access-Control-Allow-Headers'] = 'token'
                $response.Headers['Access-Control-Allow-Methods'] = 'GET'
                if ($request.HttpMethod -eq 'OPTIONS' -and $path -in '/api/flow','/api/patrol','/api/patrol/coverage') {
                    $response.StatusCode = 204
                    continue
                }
            }
            $response.Headers['Cache-Control'] = 'no-store'
            if ($request.HttpMethod -ne 'GET') {
                $response.StatusCode = 405
                continue
            }
            if ($path -eq '/') {
                $response.Redirect($entry)
                continue
            }
            if ($path -in '/api/flow','/api/patrol','/api/patrol/coverage') {
                $access = Get-SpatialAccessStatus $request.Headers['token']
                if ($access -ne 200) {
                    $response.StatusCode = $access
                    continue
                }
                $response.ContentType = 'application/json; charset=utf-8'
                $json = Read-SpatialLayer $path $request.QueryString $Connection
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
} finally { $listener.Close() }
