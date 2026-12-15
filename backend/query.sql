-- SQL Server 的参数 @x、@y、@radius 由后端绑定，投影单位为米。
DECLARE @center geometry = geometry::Point(@x, @y, 4547);
DECLARE @zone geometry = @center.STBuffer(@radius);
-- Full inspection uses this same snapshot rather than repeating all spatial work on each page.
DECLARE @limit int = CASE WHEN @inspection=1 THEN 2147483647 ELSE 50 END;

-- 先按精确距离筛选，再用源文件序号打破同距并列。
SELECT device_id, source_seq, model_name, kind, height_m, geom.STX AS x, geom.STY AS y,
       geom.STDistance(@center) AS distance_m
INTO #nearby
FROM dbo.v_device
WHERE geom.STDistance(@center) <= @radius;

SELECT
    (SELECT COUNT(*) FROM #nearby) AS total,
    (SELECT COUNT(*) FROM dbo.model WHERE geom.STIntersects(@zone) = 1) AS models,
    JSON_QUERY(ISNULL((
        SELECT n.device_id,n.model_name,n.kind,n.height_m,n.x,n.y,n.distance_m,
               -- Style 3 round-trips float values, including values that display alike.
               CONCAT(CONVERT(varchar(32),n.x,3),'|',CONVERT(varchar(32),n.y,3)) AS group_id,
               (SELECT STRING_AGG(i.label, N' / ') WITHIN GROUP (ORDER BY i.indicator_id)
                FROM dbo.device_indicator di JOIN dbo.indicator i ON di.indicator_id=i.indicator_id
                WHERE di.device_id=n.device_id) AS indicators
        FROM #nearby n ORDER BY n.distance_m,n.source_seq
        OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY FOR JSON PATH
    ), N'[]')) AS checklist,
    JSON_QUERY(ISNULL((
        SELECT TOP (8) device_id, model_name, distance_m, x, y
        FROM #nearby ORDER BY distance_m, source_seq
        FOR JSON PATH
    ), N'[]')) AS nearest,
    JSON_QUERY(ISNULL((
        SELECT x, y, CONCAT(CONVERT(varchar(32),x,3),'|',CONVERT(varchar(32),y,3)) AS group_id,
               COUNT(*) AS devices FROM #nearby GROUP BY x, y
        FOR JSON PATH
    ), N'[]')) AS points,
    JSON_QUERY(ISNULL((
        SELECT edge_id, geom.STIntersection(@zone).STLength() AS inside_m
        FROM dbo.road_edge WHERE geom.STIntersects(@zone) = 1
        ORDER BY edge_id FOR JSON PATH
    ), N'[]')) AS roads
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
