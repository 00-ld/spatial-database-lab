-- SQL Server 的参数 @x、@y、@radius 由后端绑定，投影单位为米。
DECLARE @center geometry = geometry::Point(@x, @y, 4547);
DECLARE @zone geometry = @center.STBuffer(@radius);

-- 先按精确距离筛选，再用源文件序号打破同距并列。
SELECT device_id, source_seq, model_name, geom.STX AS x, geom.STY AS y,
       geom.STDistance(@center) AS distance_m
INTO #nearby
FROM dbo.v_device
WHERE geom.STDistance(@center) <= @radius;

SELECT
    (SELECT COUNT(*) FROM #nearby) AS total,
    (SELECT COUNT(*) FROM dbo.model WHERE geom.STIntersects(@zone) = 1) AS models,
    JSON_QUERY(ISNULL((
        SELECT TOP (8) device_id, model_name, distance_m, x, y
        FROM #nearby ORDER BY distance_m, source_seq
        FOR JSON PATH
    ), N'[]')) AS nearest,
    JSON_QUERY(ISNULL((
        SELECT x, y, COUNT(*) AS devices FROM #nearby GROUP BY x, y
        FOR JSON PATH
    ), N'[]')) AS points,
    JSON_QUERY(ISNULL((
        SELECT edge_id, geom.STIntersection(@zone).STLength() AS inside_m
        FROM dbo.road_edge WHERE geom.STIntersects(@zone) = 1
        ORDER BY edge_id FOR JSON PATH
    ), N'[]')) AS roads
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
