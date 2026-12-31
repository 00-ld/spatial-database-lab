-- Compare the complete sets against a scan and the independent XYZ geometry values.
WITH windows AS (
    SELECT * FROM (VALUES
        (1,20,20,458017.93,458057.93,3854564.90,3854604.90),
        (2,20,30,457977.93,458097.93,3854524.90,3854644.90),
        (3,13,44,457917.93,458157.93,3854464.90,3854724.90)
    ) w(scenario,z1,z2,x1,x2,y1,y2)
)
SELECT scenario,point_id,1 AS delta INTO #checks FROM windows CROSS JOIN dbo.flow_point WITH(INDEX(1))
WHERE geom.Z BETWEEN z1 AND z2 AND geom.STX BETWEEN x1 AND x2 AND geom.STY BETWEEN y1 AND y2
UNION ALL
SELECT scenario,point_id,-1 FROM windows CROSS JOIN dbo.flow_point WITH(INDEX(ix_flow_zxy))
WHERE z_m BETWEEN z1 AND z2 AND x_m BETWEEN x1 AND x2 AND y_m BETWEEN y1 AND y2;

IF EXISTS (SELECT 1 FROM #checks GROUP BY scenario,point_id HAVING SUM(delta)<>0)
   OR EXISTS (SELECT 1 FROM dbo.flow_point WHERE z_m BETWEEN 21 AND 29)
   OR (SELECT COUNT(*) FROM dbo.flow_point WHERE z_m=44 AND x_m=458157.93 AND y_m=3854724.90)<>1
    THROW 51014,'XYZ scan, index or boundary mismatch.',1;
DROP TABLE #checks;
BEGIN TRY
    INSERT dbo.flow_point VALUES(-1,0,0,20,geometry::Point(0,0,4547));
    THROW 51015,'Missing Z was accepted.',1;
END TRY
BEGIN CATCH
    IF ERROR_NUMBER()<>547 THROW;
END CATCH;
BEGIN TRY
    INSERT dbo.flow_velocity VALUES(-1,0,0,0,0);
    THROW 51016,'Missing point was accepted.',1;
END TRY
BEGIN CATCH
    IF ERROR_NUMBER()<>547 THROW;
END CATCH;
-- Build the API index only after the independent XYZ experiments and measurements.
-- The primary key remains point-first for looking up a single point's time series.
CREATE NONCLUSTERED INDEX ix_flow_frame_point
    ON dbo.flow_velocity(frame_no,point_id) INCLUDE (u,v,w);
SELECT 'PASS' AS flow_checks;
