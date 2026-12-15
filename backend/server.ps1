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
$querySql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'query.sql'))
$deviceSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'devices.sql'))
$assets = @{
    '/' = @('frontend/index.html','text/html')
    '/app.js' = @('frontend/app.js','text/javascript')
    '/style.css' = @('frontend/style.css','text/css')
    '/er.svg' = @('frontend/er.svg','image/svg+xml')
    '/query.sql' = @('backend/query.sql','text/plain')
    '/edges.geojson' = @('data/edges.geojson','application/json')
    '/park.webp' = @('frontend/park.webp','image/webp')
}

function Get-QueryResult($params, $database, $sql, $lookup) {
    $cmd = $database.CreateCommand()
    $cmd.CommandText = $sql
    $cmd.CommandTimeout = 15
    try {
        $bounds = @{ x = @(456000,459000); y = @(3853000,3856000); radius = @(1,500) }
        $page = if ($null -eq $params['page']) { '1' } else { $params['page'] }
        if ($page -notmatch '^[1-9][0-9]{0,3}$') { throw [FormatException]::new() }
        $size = if ($lookup) { 12 } else { 50 }
        $cmd.Parameters.Add('@offset',[Data.SqlDbType]::Int).Value = ([int]$page - 1) * $size
        if (!$lookup) {
            $mode = $params['mode']
            if ($null -ne $mode -and ($mode -cne 'inspection' -or $page -ne '1')) {
                throw [FormatException]::new()
            }
            $cmd.Parameters.Add('@inspection',[Data.SqlDbType]::Bit).Value = ($mode -ceq 'inspection')
        }
        if ($lookup) {
            $keyword = ([string]$params['keyword']).Trim()
            if (!$keyword -or $keyword.Length -gt 64) { throw [FormatException]::new() }
            $cmd.Parameters.Add('@keyword',[Data.SqlDbType]::NVarChar,64).Value = $keyword
            $bounds = @{}
        }
        foreach ($name in $bounds.Keys) {
            $raw = $params[$name]
            if ($raw -notmatch '^\d{1,7}(\.\d{1,6})?$') { throw [FormatException]::new() }
            $number = [double]::Parse($raw,[Globalization.CultureInfo]::InvariantCulture)
            if ($number -lt $bounds[$name][0] -or $number -gt $bounds[$name][1]) {
                throw [FormatException]::new()
            }
            $cmd.Parameters.Add("@$name",[Data.SqlDbType]::Float).Value = $number
        }
        # FOR JSON can return several chunks, even for a single document.
        $reader = $cmd.ExecuteReader()
        try {
            $json = New-Object Text.StringBuilder
            while ($reader.Read()) { [void]$json.Append($reader.GetString(0)) }
            if ($lookup -and !$json.Length) { return '[]' }
            return $json.ToString()
        } finally { $reader.Dispose() }
    } finally { $cmd.Dispose() }
}

$listener = New-Object Net.HttpListener
$baseUrl = "http://localhost:$Port/"
$listener.Prefixes.Add($baseUrl)
try {
    $listener.Start()
    Write-Host "Spatial database lab: $baseUrl  Press Q to stop."
    $entry = if ($Portal) { 'http://127.0.0.1:8081/staff/index.html#map' } else { $baseUrl }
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
            if ($request.HttpMethod -ne 'GET') {
                $response.StatusCode = 405
                continue
            }
            $path = $request.Url.AbsolutePath
            $response.Headers['X-Content-Type-Options'] = 'nosniff'
            $response.Headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'"
            $origin = $request.Headers['Origin']
            if ($origin -in @('http://127.0.0.1:5173','http://localhost:5173','http://127.0.0.1:8081','http://localhost:8081')) {
                $response.Headers['Access-Control-Allow-Origin'] = $origin
                $response.Headers['Vary'] = 'Origin'
            }
            $response.Headers['Cache-Control'] = 'no-store'
            if ($path -in @('/api/query','/api/devices')) {
                $response.ContentType = 'application/json; charset=utf-8'
                $lookup = $path -eq '/api/devices'
                $sql = if ($lookup) { $deviceSql } else { $querySql }
                $json = Get-QueryResult $request.QueryString $Connection $sql $lookup
                $bytes = [Text.Encoding]::UTF8.GetBytes($json)
            } elseif ($assets.ContainsKey($path)) {
                $response.ContentType = $assets[$path][1] + '; charset=utf-8'
                $bytes = [IO.File]::ReadAllBytes((Join-Path $root $assets[$path][0]))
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
