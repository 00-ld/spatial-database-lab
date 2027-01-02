param([string]$Origin, [hashtable]$AdminHeaders)
$ErrorActionPreference='Stop'
function Invoke-InspectionCheck([string]$Path,[hashtable]$Headers,[object]$Payload,[int]$Expected=200) {
    $options=@{Uri=[uri]::new([uri]$Origin,$Path);Headers=$Headers;TimeoutSec=15;UseBasicParsing=$true}
    if ($Payload) {
        $options.Method='POST'
        $options.ContentType='application/json; charset=UTF-8'
        $options.Body=[Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Compress -Depth 6))
    }
    try {
        $result=Invoke-RestMethod @options
        $code=$result.code
    } catch { if (!$_.Exception.Response) { throw }
        $code=[int]$_.Exception.Response.StatusCode
        $result=$null
    }
    if ($code -ne $Expected) {throw "Inspection API returned $code instead of $Expected"}
    return $result.data
}
$account=@{username='inspector';password=[guid]::NewGuid().ToString('N')}
$null=Invoke-InspectionCheck '/api/auth/register' $AdminHeaders $account
$operator=@{token=(Invoke-InspectionCheck '/api/auth/login' @{} $account)}
$path='/api/inspections'
$null=Invoke-InspectionCheck $path @{} $null 401
$null=Invoke-InspectionCheck '/api/inspections?page=0' $operator $null 400
$visit=@{device='IR-TK-411';vehicle='01';road=35;completed=$false}
$plan=@{title='罐区热成像设备复查';id=[guid]::NewGuid().ToString();roads=@{'01'=@(35)};visits=@($visit,$visit)}
$null=Invoke-InspectionCheck $path $operator $plan 400
$plan.visits=@($visit)
$id=Invoke-InspectionCheck $path $operator $plan
if ($id -ne $plan.id) {throw 'Unexpected order ID'}
$null=Invoke-InspectionCheck $path $operator $plan 409
$report=@{id=$id;device=$visit.device;action='issue';note='  '}
$null=Invoke-InspectionCheck '/api/inspections/check' $operator $report 400
$report.note='Loose fitting'
$null=Invoke-InspectionCheck '/api/inspections/check' $operator $report
$null=Invoke-InspectionCheck '/api/inspections/check' $AdminHeaders $report 409
$report.action='resolve'
$report.note='Repaired'
$null=Invoke-InspectionCheck '/api/inspections/resolve' $operator $report 403
$null=Invoke-InspectionCheck '/api/inspections/resolve' $AdminHeaders $report
$null=Invoke-InspectionCheck '/api/inspections/resolve' $AdminHeaders $report 409
$closed=Invoke-InspectionCheck '/api/inspections?filter=closed' $operator
if ($closed[0].id -ne $id -or $closed[0].pending -ne 0 -or $closed[0].issues -ne 0) {throw 'Closure failed'}
$details=Invoke-InspectionCheck ([uri]::new([uri]$Origin,"/api/inspections/stops?id=$([uri]::EscapeDataString($id))").PathAndQuery) $operator
if ($details.state -ne 'resolved' -or $details.checkedBy -ne 'inspector' -or $details.resolvedBy -ne 'park_operator' -or
    $details.finding -ne 'Loose fitting' -or $details.resolution -ne 'Repaired') {throw 'Missing inspection history'}
Write-Output 'PASS: inspection roles, validation, duplicate protection, resolution and closure.'
