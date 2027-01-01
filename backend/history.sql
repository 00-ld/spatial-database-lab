-- The caller owns a transaction and the sole writer lock on the durable journal.
-- Validate types and uniqueness before conversion; the client never supplies an estimate.
SET NOCOUNT ON;
IF ISNULL(ISJSON(@payload),0)<>1
    THROW 51058,'Invalid inspection.',1;
DECLARE @fields TABLE (k nvarchar(4000),v nvarchar(max),t int);
INSERT @fields SELECT [key],[value],[type] FROM OPENJSON(@payload);
DECLARE @id nvarchar(64), @event uniqueidentifier, @seconds int;
IF (SELECT COUNT(*) FROM @fields)<>3
    THROW 51058,'Expected three inspection fields.',1;
SELECT @id=v FROM @fields
WHERE k=N'id' AND t=1 AND DATALENGTH(v) BETWEEN 2 AND 128
  AND v COLLATE Latin1_General_100_BIN2 NOT LIKE N'%[^-0-9A-Za-z_]%';
IF @id IS NULL
    THROW 51058,'Invalid device id.',1;
SELECT @event=TRY_CONVERT(uniqueidentifier,v) FROM @fields
WHERE k=N'eventId' AND t=1 AND DATALENGTH(v)=72;
IF @event IS NULL
    THROW 51058,'Invalid event id.',1;
SELECT @seconds=TRY_CONVERT(int,v) FROM @fields WHERE k=N'seconds' AND t=2;
IF @seconds IS NULL OR @seconds NOT BETWEEN 1 AND 86400
    THROW 51058,'Invalid inspection duration.',1;

IF NOT EXISTS (SELECT 1 FROM #patrol_site WHERE device_id=@id)
    THROW 51058,'Unknown installation.',1;

IF EXISTS (SELECT 1 FROM dbo.inspection_history WHERE event_id=@event)
BEGIN
    IF EXISTS (SELECT 1 FROM dbo.inspection_history WHERE event_id=@event
               AND (device_id<>@id OR check_seconds<>@seconds))
        THROW 51059,'Event already used for a different check.',1;
END
ELSE
BEGIN
    -- Several consecutive submissions can fall in the same server clock tick.
    DECLARE @now datetime2(7)=SYSUTCDATETIME();
    SELECT TOP (1) @now=DATEADD(nanosecond,100,checked_at)
    FROM dbo.inspection_history
    WHERE device_id=@id AND checked_at>=@now
    ORDER BY checked_at DESC,event_id;
    INSERT dbo.inspection_history(event_id,device_id,check_seconds,checked_at)
    SELECT @event,device_id,@seconds,@now FROM #patrol_site WHERE device_id=@id;
END;

EXEC dbo.refresh_inspection_cost @id;
SELECT c.device_id AS id,h.service_seconds AS serviceSeconds,h.history_count AS historyCount
FROM #patrol_site AS c JOIN #inspection_cost AS h ON h.device_id=c.device_id
WHERE c.device_id=@id
FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
