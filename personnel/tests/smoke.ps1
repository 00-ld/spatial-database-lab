#requires -Version 5.1
# Only run against a dedicated, empty disposable MySQL database.
param([ValidateRange(1024,65535)][int]$Port=18081)
$ErrorActionPreference = 'Stop'
$root = "http://127.0.0.1:$Port/api"
function Invoke-StaffApi {
    param([string]$Path,[string]$Method='GET',[object]$Payload,[string]$Session,[int]$Expected=200)
    $headers = @{'X-Park-Action'='setup'}
    if($Session){$headers.token=$Session}
    $options = @{Uri=([uri]::new("$root/$Path"));Method=$Method;Headers=$headers;TimeoutSec=15}
    if ($Payload) {
        $options.ContentType='application/json; charset=utf-8'
        $options.Body=[Text.Encoding]::UTF8.GetBytes(($Payload|ConvertTo-Json -Compress))
    }
    try {
        $response=Invoke-RestMethod @options
        $code=[int]$response.code
    } catch {
        if (!$_.Exception.Response){throw "No response for $Method $Path"}
        $code=[int]$_.Exception.Response.StatusCode
        $response=$null
    }
    if($code -ne $Expected){throw "Unexpected status $code for $Method $Path, expected $Expected"}
    if ($null -ne $response){return $response.data}
}
if (!(Invoke-StaffApi 'auth/setup')) {throw 'Use a fresh disposable database.'}
$admin=@{username='staff_test';password=[guid]::NewGuid().ToString('N')}
$reader=@{username='reader_test';password=[guid]::NewGuid().ToString('N')}
$null=Invoke-StaffApi 'employee/page' GET $null '' 401
$null=Invoke-StaffApi 'auth/setup' POST $admin
$null=Invoke-StaffApi 'auth/setup' POST $reader '' 409
$null=Invoke-StaffApi 'auth/login' POST $reader '' 401
$first=Invoke-StaffApi 'auth/login' POST $admin
$second=Invoke-StaffApi 'auth/login' POST $admin
if(!$first -or $first -eq $second){throw 'Distinct sessions expected'}
$null=Invoke-StaffApi 'auth/register' POST $reader $first
$regular=Invoke-StaffApi 'auth/login' POST $reader
$null=Invoke-StaffApi 'auth/register' POST $reader $regular 403
$null=Invoke-StaffApi 'auth/accounts' GET $null $regular 403
$accounts=Invoke-StaffApi 'auth/accounts' GET $null $first
if($accounts.Count -ne 2 -or $accounts[0].PSObject.Properties['password']){throw 'Account projection failed'}
$null=Invoke-StaffApi 'employee/departments?page=0' GET $null $regular 400
$entry=@{employeeNo=71501;name='Demo';age=18;gender=1;phone='10000000000';department='QA';status='在岗';jobDesc='Test'}
$null=Invoke-StaffApi 'employee' POST $entry $regular 403
$added=Invoke-StaffApi 'employee' POST $entry $first
$null=Invoke-StaffApi 'employee' POST $entry $first 400
$entry.age=61
$null=Invoke-StaffApi 'employee' POST $entry $first 400
$entry.age=60
$entry.status='休假'
$id=[long]$added.id
if ($id -le 0) {throw 'Missing record ID'}
$null=Invoke-StaffApi "employee/$id" PUT $entry $regular 403
$null=Invoke-StaffApi "employee/$id" PUT $entry $first
$groups=Invoke-StaffApi 'employee/departments' GET $null $regular
if($groups.name -ne 'QA' -or $groups.onLeave -ne 1){throw 'Department counts failed'}
if((Invoke-StaffApi 'employee/page?department=Q' GET $null $regular).counts.total -ne 0){throw 'Expected exact match'}
if((Invoke-StaffApi 'employee/page?department=QA' GET $null $regular).counts.total -ne 1){throw 'Missing employee'}
$page=Invoke-StaffApi 'employee/page?keyword=71501&size=1&page=1' GET $null $regular
if($page.counts.onLeave -ne 1 -or $page.rows[0].phone -or $page.rows[0].age){throw 'Counts or role-based filtering failed'}
$null=Invoke-StaffApi 'employee/list' GET $null $regular 403
$null=Invoke-StaffApi 'employee/page?size=101' GET $null $first 400
$null=Invoke-StaffApi "employee/$id" DELETE $null $regular 403
$null=Invoke-StaffApi "employee/$id" DELETE $null $second
if ((Invoke-StaffApi 'employee/page?keyword=71501' GET $null $first).counts.total -ne 0){throw 'Record still present'}
$null=Invoke-StaffApi 'auth/logout' POST $null $first
$null=Invoke-StaffApi 'auth/me' GET $null $first 401
$null=Invoke-StaffApi 'auth/me' GET $null $second
$null=Invoke-StaffApi 'auth/logout' POST $null $second
$null=Invoke-StaffApi 'auth/logout' POST $null $regular
Write-Host 'PASS: bootstrap, authentication, roles, CRUD, filters, validation, revocation, concurrent sessions.'
