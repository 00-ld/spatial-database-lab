SET XACT_ABORT ON;
BEGIN TRANSACTION;
CREATE TABLE dbo.flow_point (
    point_id int PRIMARY KEY,
    x_m decimal(10,2) NOT NULL,
    y_m decimal(10,2) NOT NULL,
    z_m decimal(6,2) NOT NULL CHECK (z_m IN (13,20,30,44)),
    geom geometry NOT NULL,
    CHECK (geom.STSrid=4547 AND geom.STGeometryType()='Point'
           AND geom.STIsEmpty()=0 AND geom.Z IS NOT NULL
           AND geom.STX=x_m AND geom.STY=y_m AND geom.Z=z_m)
);
CREATE TABLE dbo.flow_velocity (
    point_id int NOT NULL REFERENCES dbo.flow_point(point_id),
    frame_no tinyint NOT NULL CHECK (frame_no BETWEEN 0 AND 9),
    u float NOT NULL, v float NOT NULL, w float NOT NULL,
    PRIMARY KEY (point_id, frame_no)
);
INSERT dbo.flow_point(point_id,x_m,y_m,z_m,geom)
SELECT id,x,y,z,geometry::STGeomFromText(CONCAT('POINT (',x,' ',y,' ',z,')'),4547)
FROM OPENJSON(@flow) WITH (id int, x decimal(10,2), y decimal(10,2), z decimal(6,2));

INSERT dbo.flow_velocity(point_id,frame_no,u,v,w)
SELECT p.id,f.[key],JSON_VALUE(f.value,'strict $[0]'),JSON_VALUE(f.value,'strict $[1]'),JSON_VALUE(f.value,'strict $[2]')
FROM OPENJSON(@flow) WITH (id int,frames nvarchar(max) AS JSON) p
CROSS APPLY OPENJSON(p.frames) f;

IF (SELECT COUNT(*) FROM dbo.flow_point)<>728
   OR (SELECT COUNT(*) FROM dbo.flow_velocity)<>7280
   OR EXISTS (SELECT 1 FROM dbo.flow_point GROUP BY z_m HAVING COUNT(*)<>182)
   OR EXISTS (SELECT 1 FROM dbo.flow_point GROUP BY x_m,y_m,z_m HAVING COUNT(*)>1)
   OR EXISTS (SELECT 1 FROM dbo.flow_point
              WHERE x_m NOT BETWEEN 457917.93 AND 458157.93 OR (x_m-457917.93)%20<>0
                 OR y_m NOT BETWEEN 3854464.90 AND 3854724.90 OR (y_m-3854464.90)%20<>0)
    THROW 51012,'Unexpected flow grid or missing frames.',1;
COMMIT;
UPDATE STATISTICS dbo.flow_point WITH FULLSCAN;
SELECT z_m, COUNT(*) AS points, MIN(x_m) AS min_x, MAX(x_m) AS max_x,
       MIN(y_m) AS min_y, MAX(y_m) AS max_y
FROM dbo.flow_point GROUP BY z_m ORDER BY z_m;
GO
-- Identical range predicates in both phases. Keep network and plan collection outside the timer.
CREATE PROCEDURE dbo.measure_flow @phase varchar(6), @capture bit=0
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @round int=0, @i int, @hits int, @start datetime2(7), @case int;
    WHILE @round<=21
    BEGIN
        SET @case=1;
        WHILE @case<=3
        BEGIN
            SET @i=0;
            SET @start=SYSUTCDATETIME();
            WHILE @i<CASE WHEN @capture=1 THEN 1 ELSE 500 END
            BEGIN
                IF @case=1
                    SELECT @hits=COUNT(*) FROM dbo.flow_point
                    WHERE z_m=20 AND x_m BETWEEN 458017.93 AND 458057.93
                          AND y_m BETWEEN 3854564.90 AND 3854604.90;
                ELSE IF @case=2
                    SELECT @hits=COUNT(*) FROM dbo.flow_point
                    WHERE z_m IN (20,30) AND x_m BETWEEN 457977.93 AND 458097.93
                          AND y_m BETWEEN 3854524.90 AND 3854644.90;
                ELSE
                    SELECT @hits=COUNT(*) FROM dbo.flow_point
                    WHERE z_m BETWEEN 13 AND 44 AND x_m BETWEEN 457917.93 AND 458157.93
                          AND y_m BETWEEN 3854464.90 AND 3854724.90;
                SET @i+=1;
            END;
            IF @capture=0
                INSERT #timings VALUES (@phase,@case,@round,@hits,
                DATEDIFF_BIG(nanosecond,@start,SYSUTCDATETIME())/500000.0);
            IF @hits<>CASE @case WHEN 1 THEN 9 WHEN 2 THEN 98 ELSE 728 END
                THROW 51013,'Unexpected range count.',1;
            SET @case+=1;
        END;
        IF @capture=1 RETURN;
        SET @round+=1;
    END;
END;
GO
CREATE TABLE #timings(phase varchar(6),scenario int,round_no int,hits int,mean_us decimal(12,4));
CREATE TABLE #membership(phase varchar(6),scenario int,point_id int);
EXEC dbo.measure_flow 'before';
INSERT #membership
SELECT 'before',1,point_id FROM dbo.flow_point
WHERE z_m=20 AND x_m BETWEEN 458017.93 AND 458057.93 AND y_m BETWEEN 3854564.90 AND 3854604.90
UNION ALL SELECT 'before',2,point_id FROM dbo.flow_point
WHERE z_m IN (20,30) AND x_m BETWEEN 457977.93 AND 458097.93 AND y_m BETWEEN 3854524.90 AND 3854644.90
UNION ALL SELECT 'before',3,point_id FROM dbo.flow_point
WHERE z_m BETWEEN 13 AND 44 AND x_m BETWEEN 457917.93 AND 458157.93 AND y_m BETWEEN 3854464.90 AND 3854724.90;
GO
-- FLOW_PLAN
EXEC dbo.measure_flow 'before',1;
GO
GO
CREATE NONCLUSTERED INDEX ix_flow_zxy ON dbo.flow_point(z_m,x_m,y_m);
GO
EXEC dbo.measure_flow 'after';
INSERT #membership
SELECT 'after',1,point_id FROM dbo.flow_point
WHERE z_m=20 AND x_m BETWEEN 458017.93 AND 458057.93 AND y_m BETWEEN 3854564.90 AND 3854604.90
UNION ALL SELECT 'after',2,point_id FROM dbo.flow_point
WHERE z_m IN (20,30) AND x_m BETWEEN 457977.93 AND 458097.93 AND y_m BETWEEN 3854524.90 AND 3854644.90
UNION ALL SELECT 'after',3,point_id FROM dbo.flow_point
WHERE z_m BETWEEN 13 AND 44 AND x_m BETWEEN 457917.93 AND 458157.93 AND y_m BETWEEN 3854464.90 AND 3854724.90;
GO
-- FLOW_PLAN
EXEC dbo.measure_flow 'after',1;
GO
SELECT * FROM #timings WHERE round_no>0 ORDER BY scenario,phase DESC,round_no;
SELECT DISTINCT scenario,phase,hits,
    CAST(PERCENTILE_CONT(0.5) WITHIN GROUP(ORDER BY mean_us)
         OVER(PARTITION BY phase,scenario) AS decimal(12,3)) AS median_us
INTO #summary FROM #timings WHERE round_no>0;
SELECT * FROM #summary ORDER BY scenario,phase DESC;
SELECT OBJECT_NAME(object_id) AS table_name,index_id,row_count,used_page_count*8 AS used_kib
FROM sys.dm_db_partition_stats WHERE object_id IN (OBJECT_ID('dbo.flow_point'),OBJECT_ID('dbo.flow_velocity'))
ORDER BY table_name,index_id;
IF EXISTS (SELECT 1 FROM #membership GROUP BY scenario,point_id HAVING COUNT(DISTINCT phase)<>2)
    THROW 51017,'Point membership changed after indexing.',1;
DROP TABLE #membership, #timings;
SELECT point_id,frame_no,u,v,w FROM dbo.flow_velocity ORDER BY point_id,frame_no;
