#requires -Version 5.1
# Start run.ps1 -Web -NoBrowser -Portal in another Windows PowerShell process.
# Only the MySQL binaries are reused. No connection is made to an existing MySQL service.
param(
    [ValidateRange(1024,65535)][int]$Port=8765,
    [ValidateRange(1,1800)][int]$WaitSeconds=180,
    [string]$MySqlBin,
    [switch]$Browser,
    [switch]$UseBuiltJar
)
$ErrorActionPreference='Stop'
if ($Browser -and $Port -ne 8765) { throw 'Browser mode requires spatial API port 8765.' }
$staff=Join-Path $PSScriptRoot '../personnel'
$origin='http://127.0.0.1:8081'
$spatial="http://localhost:$Port"
function Find-MySqlTools {
    $candidates=@()
    if ($MySqlBin) { $candidates+=@($MySqlBin) }
    else {
        $candidates+=@($env:MYSQL_BIN_PATH, $env:MYSQL_BIN, 'C:\tools\mysql\current\bin')
        foreach ($service in Get-CimInstance Win32_Service -Filter "Name LIKE 'MySQL%'") {
            if ($service.PathName -match '^"?(.+?)\\mysqld\.exe') { $candidates+=$Matches[1] }
        }
        foreach ($pattern in 'C:\Program Files\MySQL\MySQL Server 8*\bin','C:\tools\mysql*\*\bin','C:\mysql*\bin') {
            $candidates+=@(Get-Item -Path $pattern -ErrorAction SilentlyContinue | ForEach-Object FullName)
        }
        $candidates+=@(Get-Command mysqld.exe -All -ErrorAction SilentlyContinue | ForEach-Object { Split-Path $_.Source })
    }
    foreach ($bin in $candidates) {
        if (!$bin -or !(Test-Path -LiteralPath "$bin\mysqld.exe") -or !(Test-Path -LiteralPath "$bin\mysql.exe")) { continue }
        if (!(Test-Path -LiteralPath "$bin\..\share")) { continue }
        return (Get-Item -LiteralPath $bin).FullName
    }
    throw 'MySQL 8 server binaries not found. Supply -MySqlBin pointing to the MySQL bin directory.'
}
function Wait-Ready([string]$Name,[scriptblock]$Probe,[Diagnostics.Process]$Process) {
    $clock=[Diagnostics.Stopwatch]::StartNew()
    do {
        if ($Process -and $Process.HasExited) { throw "$Name exited ($($Process.ExitCode))." }
        if (& $Probe) { return }
        Start-Sleep -Milliseconds 700
    } while ($clock.Elapsed.TotalSeconds -lt $WaitSeconds)
    throw "$Name was not ready after $WaitSeconds seconds."
}
function Invoke-Portal([string]$Path,[hashtable]$Headers=@{},[string]$Body) {
    $request=@{Uri="$origin/api/$Path";Headers=$Headers;TimeoutSec=15;UseBasicParsing=$true}
    if ($Body) {
        $request.Method='Post'
        $request.ContentType='application/json; charset=UTF-8'
        $request.Body=[Text.Encoding]::UTF8.GetBytes($Body)
    }
    $reply=Invoke-RestMethod @request
    if ($reply.code -ne 200) { throw "Portal request $Path failed with code $($reply.code)." }
    return $reply.data
}
function Test-Unauthorized([string]$Uri,[hashtable]$Headers=@{}) {
    try { $null=Invoke-WebRequest -UseBasicParsing -Uri $Uri -Headers $Headers -TimeoutSec 5 }
    catch { if (!$_.Exception.Response) { throw } return ([int]$_.Exception.Response.StatusCode -eq 401) }
    return $false
}
$bin=Find-MySqlTools
$mysqlServer=Join-Path $bin 'mysqld.exe'
$mysqlClient=Join-Path $bin 'mysql.exe'
$base=Split-Path $bin
$java=(Get-Command java.exe).Source
if (Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue) {
    throw 'The test requires an unused port 8081.'
}
if (!$UseBuiltJar) {
    & mvn.cmd -B -ntp -f (Join-Path $staff 'pom.xml') package '-DskipTests'
    if ($LASTEXITCODE) { throw 'Maven package failed.' }
}
$jar=Get-Item -LiteralPath (Join-Path $staff 'target/park-personnel-1.0.0.jar')
$tmp=Join-Path ([IO.Path]::GetTempPath()) ('ParkPortal-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $tmp
$db=$app=$null
try {
    $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    $listener.Start()
    try { $dbPort=$listener.LocalEndpoint.Port } finally { $listener.Stop() }
    $dbPassword=[guid]::NewGuid().ToString('N')
    $stopPassword=[guid]::NewGuid().ToString('N')
    $init=Join-Path $tmp 'init.sql'
    $client=Join-Path $tmp 'client.ini'
    $sql=@"
ALTER USER 'root'@'localhost' ACCOUNT LOCK;
CREATE DATABASE park_ci CHARACTER SET utf8mb4;
CREATE USER 'park_ci'@'127.0.0.1' IDENTIFIED BY '$dbPassword';
GRANT ALL ON park_ci.* TO 'park_ci'@'127.0.0.1';
CREATE USER 'park_stop'@'127.0.0.1' IDENTIFIED BY '$stopPassword';
GRANT SHUTDOWN ON *.* TO 'park_stop'@'127.0.0.1';
"@
    [IO.File]::WriteAllText($init,$sql,[Text.Encoding]::ASCII)
    $config="[client]`nhost=127.0.0.1`nport=$dbPort`nprotocol=TCP`nconnect-timeout=3`nuser=park_stop`npassword=$stopPassword`n"
    [IO.File]::WriteAllText($client,$config,[Text.Encoding]::ASCII)
    $common='--no-defaults --console --basedir="{0}" --datadir="{1}\data" --secure-file-priv=NULL' -f $base,$tmp
    $bootstrap=Start-Process $mysqlServer -ArgumentList "$common --initialize-insecure" -PassThru -NoNewWindow -Wait -RedirectStandardError "$tmp\bootstrap.log"
    if ($bootstrap.ExitCode) { throw 'MySQL initialization failed.' }
    $options=$common+(' --port={0} --bind-address=127.0.0.1 --mysqlx=OFF --skip-name-resolve --init-file="{1}"' -f $dbPort,$init)
    $db=Start-Process $mysqlServer -ArgumentList $options -PassThru -NoNewWindow -RedirectStandardError "$tmp\mysql.log"
    Wait-Ready 'MySQL' {
        $probe=New-Object Net.Sockets.TcpClient
        try { $probe.Connect('127.0.0.1',$dbPort); return $true } catch { return $false } finally { $probe.Dispose() }
    } $db
    $version=& $mysqlClient "--defaults-file=$client" -N -B -e 'SELECT VERSION();'
    if ($LASTEXITCODE -or !$version) { throw 'MySQL connection failed.' }
    Write-Output "Isolated MySQL $version ready."
    Remove-Item -LiteralPath $init
    $appInfo=[Diagnostics.ProcessStartInfo]::new()
    $appInfo.FileName=$java
    $appInfo.WorkingDirectory=$jar.DirectoryName
    $appInfo.UseShellExecute=$false
    $appInfo.Arguments="-Xmx384m -jar $($jar.Name)"
    $vars=$appInfo.EnvironmentVariables
    $vars['SERVER_PORT']='8081'
    $vars['SPRING_DATASOURCE_URL']="jdbc:mysql://127.0.0.1:$dbPort/park_ci?serverTimezone=Asia/Shanghai"
    $vars['SPRING_DATASOURCE_USERNAME']='park_ci'
    $vars['SPRING_DATASOURCE_PASSWORD']=$dbPassword
    $vars['JWT_SECRET']=[guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N')
    $app=[Diagnostics.Process]::Start($appInfo)
    $vars.Clear()
    Wait-Ready 'Java portal' {
        try { return (Invoke-Portal 'auth/setup') } catch { return $false }
    } $app
    $admin=@{username='park_operator';password=[guid]::NewGuid().ToString('N')} | ConvertTo-Json -Compress
    $null=Invoke-Portal 'auth/setup' @{'X-Park-Action'='setup'} $admin
    $token=Invoke-Portal 'auth/login' @{} $admin
    $headers=@{token=$token}
    if (!$token -or (Invoke-Portal 'auth/me' $headers).role -ne 'admin') { throw 'Admin login failed.' }
    $record='{"employeeNo":70001,"name":"Operator","department":"Patrol","status":"\u5728\u5c97","jobDesc":"Dispatch","age":30,"gender":1,"phone":"00000000000"}'
    $null=Invoke-Portal 'employee' $headers $record
    $page=Invoke-Portal 'employee/page?keyword=70001' $headers
    if ($page.counts.present -ne 1 -or $page.rows[0].employeeNo -ne 70001) { throw 'Employee persistence failed.' }
    Write-Output 'PASS: MySQL bootstrap, Java authentication, employee insert and filtered read.'
    Wait-Ready 'Spatial API' { Test-Unauthorized "$spatial/api/patrol" }
    $secure=ConvertTo-SecureString -String $token -AsPlainText -Force
    & (Join-Path $PSScriptRoot 'web.ps1') -Port $Port -SessionToken $secure
    $legs=[Uri]::EscapeDataString('[[13,23],[24,33,32,31],[2,3,39],[22]]')
    $schedule=Invoke-RestMethod -Headers $headers -TimeoutSec 15 -UseBasicParsing -Uri "$spatial/api/patrol/schedule?legs=$legs&speed=10&dwell=2&departure=2026-12-16T23%3A50"
    if ($schedule.Count -ne 4 -or $schedule[-1].arrival -ne '2026-12-17 00:06:13') { throw 'Schedule API failed.' }
    & (Join-Path $PSScriptRoot 'inspection-api.ps1') -Origin $origin -AdminHeaders $headers
    if ($Browser) {
        $account=@{username='dispatcher';password=[guid]::NewGuid().ToString('N')}
        $null=Invoke-Portal 'auth/register' $headers ($account | ConvertTo-Json -Compress)
        $ui=[Diagnostics.ProcessStartInfo]::new()
        $ui.FileName=(Get-Command node.exe).Source
        $ui.WorkingDirectory=$PSScriptRoot
        $ui.Arguments='live-browser.mjs'
        $ui.UseShellExecute=$false
        $ui.EnvironmentVariables['PARK_UI_USERNAME']=$account.username
        $ui.EnvironmentVariables['PARK_UI_PASSWORD']=$account.password
        $chromeTest=[Diagnostics.Process]::Start($ui)
        $ui.EnvironmentVariables.Clear()
        try {
            if (!$chromeTest.WaitForExit(180000)) { $chromeTest.Kill(); throw 'Browser verification timed out.' }
            if ($chromeTest.ExitCode) { throw 'Browser verification failed.' }
        } finally { $chromeTest.Dispose() }
    }
    $null=Invoke-Portal 'auth/logout' $headers '{}'
    if (!(Test-Unauthorized "$origin/api/auth/me" $headers) -or !(Test-Unauthorized "$spatial/api/patrol" $headers)) {
        throw 'Revoked session was accepted.'
    }
    Write-Output 'PASS: overnight schedule and revoked token rejected by both services.'
} finally {
    if ($app -and !$app.HasExited) { $app.Kill(); $null=$app.WaitForExit(10000) }
    if ($db -and !$db.HasExited) {
        & $mysqlClient "--defaults-file=$client" -e 'SHUTDOWN;' | Out-Null
        if (!$db.WaitForExit(15000)) { $db.Kill(); $null=$db.WaitForExit(10000) }
    }
    if ($app) { $app.Dispose() }
    if ($db) { $db.Dispose() }
    Remove-Item -LiteralPath $tmp -Recurse -Force
}
