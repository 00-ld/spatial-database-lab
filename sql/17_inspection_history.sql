-- One operator-confirmed check per event. No driving, parking or walking time.
-- The local service restores its durable journal after creating this lab database.
CREATE TABLE dbo.inspection_history (
    event_id uniqueidentifier NOT NULL PRIMARY KEY NONCLUSTERED,
    device_id nvarchar(64) NOT NULL REFERENCES dbo.device(device_id),
    checked_at datetime2(7) NOT NULL DEFAULT SYSUTCDATETIME(),
    check_seconds int NOT NULL CHECK (check_seconds BETWEEN 1 AND 86400)
);
CREATE UNIQUE CLUSTERED INDEX ix_inspection_recent
    ON dbo.inspection_history(device_id,checked_at DESC,event_id);
GO
-- Bound the window *before* ordering by duration. A single atypical visit
-- cannot drag the median towards an extreme once there are >=3 observations.
CREATE FUNCTION dbo.inspection_estimate(@device_id nvarchar(64))
RETURNS TABLE
AS RETURN (
    SELECT TOP (1) COUNT(*) OVER () AS history_count,
           CONVERT(int,ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP
                    (ORDER BY recent.check_seconds) OVER (),0)) AS service_seconds
    FROM (
        SELECT TOP (21) h.check_seconds
        FROM dbo.inspection_history AS h
        WHERE h.device_id=@device_id
        ORDER BY h.checked_at DESC,h.event_id
    ) AS recent
);
GO
-- One connection owns the local service. Keep derived values session-local:
-- hydrate on restore, then update only the affected device in the write tx.
CREATE TABLE #inspection_cost (
    device_id nvarchar(64) COLLATE DATABASE_DEFAULT NOT NULL PRIMARY KEY,
    history_count int NOT NULL,
    service_seconds int NOT NULL
);
GO
CREATE PROCEDURE dbo.refresh_inspection_cost @device nvarchar(64) = NULL AS
BEGIN
    SET NOCOUNT ON;
    IF @device IS NULL
    BEGIN
        TRUNCATE TABLE #inspection_cost;
        INSERT #inspection_cost(device_id,history_count,service_seconds)
        SELECT d.device_id,h.history_count,h.service_seconds
        FROM (SELECT DISTINCT device_id FROM dbo.inspection_history) AS d
        CROSS APPLY dbo.inspection_estimate(d.device_id) AS h;
    END
    ELSE
    BEGIN
        DELETE #inspection_cost WHERE device_id=@device;
        INSERT #inspection_cost(device_id,history_count,service_seconds)
        SELECT @device,history_count,service_seconds FROM dbo.inspection_estimate(@device);
    END
END;
