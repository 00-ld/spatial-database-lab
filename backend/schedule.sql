-- One result row per driving leg. Local planned time, with no implicit timezone conversion.
SET NOCOUNT ON;
IF ISJSON(@legs)<>1 OR LEFT(@legs,1)<>'[' OR @speed NOT IN (5,10,15,20)
   OR @dwell NOT BETWEEN 0 AND 60 OR (SELECT COUNT(*) FROM OPENJSON(@legs)) NOT BETWEEN 1 AND 7
    THROW 51052,'Invalid schedule.',1;
IF EXISTS (SELECT 1 FROM OPENJSON(@legs) WHERE [type]<>4)
    THROW 51052,'Expected arrays of road numbers.',1;
DECLARE @travel TABLE (seq int PRIMARY KEY, distance_m float NOT NULL);
INSERT @travel
SELECT CONVERT(int,s.[key]),SUM(e.shape.STLength())
FROM OPENJSON(@legs) s CROSS APPLY OPENJSON(s.value) r
LEFT JOIN dbo.patrol_edge e ON r.[type]=2 AND r.value=CONVERT(nvarchar(10),CONVERT(int,RIGHT(e.id,3)))
GROUP BY s.[key]
HAVING COUNT(*) BETWEEN 1 AND 33 AND COUNT(e.id)=COUNT(*);
IF @@ROWCOUNT<>(SELECT COUNT(*) FROM OPENJSON(@legs))
    THROW 51052,'Invalid road in schedule.',1;
WITH times AS (
 SELECT seq,distance_m,DATEADD(second,CAST(ROUND(SUM(distance_m) OVER(ORDER BY seq ROWS UNBOUNDED PRECEDING)*3.6/@speed,0) AS int)
     +seq*@dwell*60,@departure) AS eta,MAX(seq) OVER() AS last_seq
 FROM @travel
)
SELECT seq,ROUND(distance_m,1) AS meters,CONVERT(char(19),eta,120) AS arrival,
 CONVERT(char(19),DATEADD(minute,CASE WHEN seq=last_seq THEN 0 ELSE @dwell END,eta),120) AS departure
FROM times ORDER BY seq FOR JSON PATH;
