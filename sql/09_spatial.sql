DECLARE @q geometry=geometry::Point(458012.818,3854827.461,4547);
DECLARE @area geometry=@q.STBuffer(100);
SELECT COUNT(*) AS all_points,
       SUM(CASE WHEN geom.STX BETWEEN 457988.818 AND 458036.818
                     AND geom.STY BETWEEN 3854803.461 AND 3854851.461 THEN 1 ELSE 0 END) AS in_square,
       SUM(CASE WHEN geom.STDistance(@q)<=24 THEN 1 ELSE 0 END) AS in_circle
FROM dbo.installation;
SELECT TOP (1) model_id,model_name,geom.STArea() AS rectangle_m2
FROM dbo.model WHERE geom.STIntersects(@q)=1 ORDER BY geom.STArea(),model_id;
SELECT COUNT(*) AS intersecting_rectangles FROM dbo.model WHERE geom.STIntersects(@area)=1;
SELECT edge_id,geom.STLength() AS total_m,geom.STIntersection(@area).STLength() AS inside_m
FROM dbo.road_edge WHERE geom.STIntersects(@area)=1 ORDER BY edge_id;
SELECT MAX(start_error_m) AS max_start_m,MAX(end_error_m) AS max_end_m FROM dbo.v_road;
DECLARE @cover geometry;
SELECT @cover=geometry::UnionAggregate(p.geom.STBuffer(p.radius_m))
FROM dbo.installation p JOIN dbo.device_indicator b ON b.device_id=p.device_id
JOIN dbo.indicator i ON i.indicator_id=b.indicator_id
WHERE i.label='CH4(%LEL)' AND p.radius_m>0 AND p.geom.STDistance(@q)<=100+p.radius_m;
SET @cover=ISNULL(@cover,geometry::STGeomFromText('POLYGON EMPTY',4547));
SELECT @area.STArea() AS area_m2,@area.STIntersection(@cover).STArea() AS covered_m2,
       @area.STDifference(@cover).STArea() AS uncovered_m2,
       100*@area.STIntersection(@cover).STArea()/@area.STArea() AS coverage_pct;
-- 空间连接。统计各路段 24 m 范围内的监测设备，同一设备可命中多段道路。
SELECT TOP (8) e.edge_id,COUNT(*) AS devices
FROM dbo.road_edge e JOIN dbo.installation p ON p.geom.STDistance(e.geom)<=24
GROUP BY e.edge_id ORDER BY devices DESC,e.edge_id;
