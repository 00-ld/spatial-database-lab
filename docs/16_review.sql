-- SQL Server 2019。仅供课程快照复核，在 15_patrol_distance.sql 之后的同一连接中运行。
-- 只查询业务表，使用批内表变量保存对照结果。执行步骤见 docs/README.md。
SET NOCOUNT ON;
DECLARE @q geometry = geometry::Point(458012.818, 3854827.461, 4547);

-- 1. 先限定半径，再排序。同距时按唯一的源序号取舍。
SELECT TOP (8) i.device_id, i.source_seq, i.geom.STDistance(@q) AS distance_m
FROM dbo.installation AS i
WHERE i.geom.STDistance(@q) <= 24
ORDER BY i.geom.STDistance(@q), i.source_seq;

IF (SELECT COUNT(*) FROM dbo.installation WHERE geom.STDistance(@q) <= 24) <> 17
    THROW 51201, N'24 米范围应命中 17 台设备', 1;

-- 2. 相交只负责筛选，长度在裁剪后计算。点接触的线段贡献长度为零。
DECLARE @area geometry = @q.STBuffer(100);
DECLARE @segments int, @inside float;
SELECT @segments = COUNT(*),
       @inside = SUM(e.geom.STIntersection(@area).STLength())
FROM dbo.road_edge AS e
WHERE e.geom.STIntersects(@area) = 1;
IF @segments <> 4 OR @inside IS NULL OR ABS(@inside - 358.9498047) > 0.01
    THROW 51202, N'100 米缓冲区内道路数量或长度发生变化', 1;
SELECT @segments AS intersecting_edges, @inside AS inside_m;

-- 3. 仅需面积时复用交集面积。几何边界仍需用 STDifference 单独生成。
-- 与 09_spatial.sql 采用相同缓冲精度及同一指标，先合并设备缓冲区以消除重叠。
DECLARE @cover geometry;
SELECT @cover = geometry::UnionAggregate(i.geom.STBuffer(i.radius_m))
FROM dbo.installation AS i
JOIN dbo.device_indicator AS di ON di.device_id = i.device_id
JOIN dbo.indicator AS k ON k.indicator_id = di.indicator_id
WHERE k.label = N'CH4(%LEL)' AND i.radius_m > 0
  AND i.geom.STDistance(@q) <= 100 + i.radius_m;
SET @cover = ISNULL(@cover, geometry::STGeomFromText('POLYGON EMPTY', 4547));
DECLARE @area_m2 float = @area.STArea();
DECLARE @covered_m2 float = @area.STIntersection(@cover).STArea();
-- 对照用的差集运算不应放入优化后查询的计时区间。
DECLARE @reference_m2 float = @area.STDifference(@cover).STArea();
IF @covered_m2 IS NULL OR @reference_m2 IS NULL OR
   ABS(@area_m2 - @covered_m2 - @reference_m2) > 0.01
    THROW 51203, N'面积差与几何差集对照超过 0.01 平方米', 1;
SELECT @area_m2 AS area_m2, @covered_m2 AS covered_m2,
       @area_m2 - @covered_m2 AS uncovered_m2,
       100.0 * @covered_m2 / NULLIF(@area_m2, 0) AS coverage_pct;

-- 4. 同一方案对比“先求最短距离”和“先过滤、后去重”。
-- 01 号车，无封路。0 为最短路线，-1 为添加顺序，12 和 22 为两条补巡路线。
DECLARE @legs TABLE (plan_id int NOT NULL, road int NOT NULL);
INSERT INTO @legs (plan_id, road)
SELECT CONVERT(int, p.[key]), CONVERT(int, e.value)
FROM OPENJSON(N'{
 "0":[13,23,24,33,32,31,2,3,39,22],
 "-1":[13,23,24,33,32,31,31,32,33,24,24,25,26,41,40,22],
 "12":[13,23,24,25,37,38,9,9,38,37,25,33,32,31,2,3,39,22],
 "22":[13,23,24,33,32,31,2,35,21,22]
}') AS p
CROSS APPLY OPENJSON(p.value) AS e;

DECLARE @baseline TABLE (plan_id int, device_id nvarchar(64), PRIMARY KEY(plan_id, device_id));
DECLARE @hits TABLE (plan_id int, device_id nvarchar(64), PRIMARY KEY(plan_id, device_id));
INSERT INTO @baseline (plan_id, device_id)
SELECT l.plan_id, d.device_id
FROM @legs AS l
JOIN #patrol_distance AS d ON d.road = l.road
GROUP BY l.plan_id, d.device_id
HAVING MIN(d.meters) <= 25;

-- 仅保留已覆盖名单。需要展示未覆盖设备的精确距离时，仍应计算全体最小值。
INSERT INTO @hits (plan_id, device_id)
SELECT DISTINCT r.plan_id, d.device_id
FROM (SELECT DISTINCT plan_id, road FROM @legs) AS r
JOIN #patrol_distance AS d ON d.road = r.road
WHERE d.meters <= 25;

IF EXISTS (SELECT plan_id, device_id FROM @baseline EXCEPT SELECT plan_id, device_id FROM @hits)
   OR EXISTS (SELECT plan_id, device_id FROM @hits EXCEPT SELECT plan_id, device_id FROM @baseline)
    THROW 51204, N'两种查询得到的设备名单不一致', 1;
IF EXISTS (
    SELECT v.plan_id FROM (VALUES (0,100),(-1,164),(12,168),(22,116)) AS v(plan_id, expected)
    WHERE v.expected <> (SELECT COUNT(*) FROM @hits AS h WHERE h.plan_id = v.plan_id)
)
    THROW 51205, N'25 米覆盖数与课程快照不一致', 1;

-- 里程单独保留全部通行记录，避免和设备连接后重复计长。
;WITH mileage AS (
    SELECT l.plan_id, SUM(e.shape.STLength()) AS meters
    FROM @legs AS l
    JOIN dbo.patrol_edge AS e ON e.id = 'e-' + RIGHT('000' + CONVERT(varchar(3), l.road), 3)
    GROUP BY l.plan_id
)
SELECT m.plan_id, ROUND(m.meters, 2) AS meters, COUNT(*) AS covered_devices,
       COUNT(*) - COUNT(b.device_id) AS gained,
       (SELECT COUNT(*) FROM @hits WHERE plan_id = 0) - COUNT(b.device_id) AS lost
FROM mileage AS m
JOIN @hits AS h ON h.plan_id = m.plan_id
LEFT JOIN @hits AS b ON b.plan_id = 0 AND b.device_id = h.device_id
GROUP BY m.plan_id, m.meters
ORDER BY m.plan_id;
