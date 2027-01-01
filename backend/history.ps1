#requires -Version 5.1
# LocalDB is rebuilt on every launch. Keep a single, private, restorable snapshot
# outside the generated reports, under the same exclusive lock for the whole run.
$inspectionSql = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'history.sql'))
$inspectionUtf8 = [Text.UTF8Encoding]::new($false,$true)

function Restore-InspectionHistory([Data.SqlClient.SqlConnection]$Database,[string]$File) {
    if (![IO.File]::Exists($File)) { return }
    $cmd=$Database.CreateCommand()
    try {
        $cmd.CommandText=@'
SET NOCOUNT ON;
IF ISNULL(ISJSON(@journal),0)<>1 OR LEFT(LTRIM(@journal),1)<>N'['
    THROW 51058,'Invalid inspection journal. Restore a valid backup before starting.',1;
INSERT dbo.inspection_history(event_id,device_id,checked_at,check_seconds)
SELECT event_id,device_id,checked_at,check_seconds
FROM OPENJSON(@journal) WITH (
    event_id uniqueidentifier,device_id nvarchar(64),checked_at datetime2(7),check_seconds int
);
EXEC dbo.refresh_inspection_cost;
'@
        $cmd.Parameters.Add('@journal',[Data.SqlDbType]::NVarChar,-1).Value=[IO.File]::ReadAllText($File,$inspectionUtf8)
        [void]$cmd.ExecuteNonQuery()
    } finally { $cmd.Dispose() }
}

function Save-Inspection([Data.SqlClient.SqlConnection]$Database,[string]$File,[string]$Payload) {
    $cmd=$Database.CreateCommand()
    $tx=$Database.BeginTransaction()
    $tmp=$File+'.tmp'
    try {
        $cmd.Transaction=$tx
        $cmd.CommandText=$inspectionSql
        $cmd.Parameters.Add('@payload',[Data.SqlDbType]::NVarChar,4096).Value=$Payload
        $reply=$cmd.ExecuteScalar()
        if (!$reply) { throw 'Missing inspection result.' }
        $cmd.Parameters.Clear()
        # Embed FOR JSON in a scalar expression to avoid the driver's 2033-char chunks.
        $cmd.CommandText=@'
SELECT (SELECT event_id,device_id,checked_at,check_seconds
        FROM dbo.inspection_history ORDER BY device_id,checked_at DESC,event_id FOR JSON PATH);
'@
        $journal=$cmd.ExecuteScalar()
        [IO.File]::WriteAllText($tmp,$journal,$inspectionUtf8)
        if ([IO.File]::Exists($File)) {
            [IO.File]::Replace($tmp,$File,$File+'.bak')
        } else {
            [IO.File]::Move($tmp,$File)
        }
        $tx.Commit()
        return $reply
    } finally {
        $tx.Dispose()
        $cmd.Dispose()
        if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
    }
}
