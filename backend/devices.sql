SET NOCOUNT ON;
IF @page NOT BETWEEN 1 AND 134 OR @radius NOT IN (0,25,50,100,200)
   OR @x NOT BETWEEN 0 AND 1000 OR @y NOT BETWEEN 0 AND 540
   OR @scope NOT IN ('all','gap','ready','covered') OR @limit NOT IN (10,25,50,100)
   OR ISJSON(@plans)<>1 OR LEFT(@plans,1)<>'{'
    THROW 51053,'Invalid device search.',1;
-- Parse each array once. Retain repeated roads for distance travelled.
DECLARE @routes TABLE (plan_id int, legs nvarchar(max), kind int);
INSERT @routes
SELECT TRY_CONVERT(int,NULLIF([key],N'')),value,[type] FROM OPENJSON(@plans);
IF (SELECT COUNT(*) FROM @routes)>36
   OR EXISTS (SELECT 1 FROM @routes WHERE kind<>4 OR plan_id IS NULL OR plan_id NOT BETWEEN -1 AND 34)
   OR EXISTS (SELECT 1 FROM @routes GROUP BY plan_id HAVING COUNT(*)>1)
    THROW 51053,'Invalid route list.',1;

DECLARE @legs TABLE (plan_id int,road int);
INSERT @legs
SELECT p.plan_id,CASE WHEN r.[type]=2 THEN TRY_CONVERT(int,r.value) END
FROM @routes p OUTER APPLY OPENJSON(p.legs) r;
IF (@plans<>N'{}' AND NOT EXISTS(SELECT 1 FROM @legs WHERE plan_id=0))
   OR EXISTS(SELECT 1 FROM @legs WHERE road IS NULL OR road NOT BETWEEN 1 AND 46)
   OR EXISTS(SELECT 1 FROM @legs GROUP BY plan_id HAVING COUNT(*)>231)
    THROW 51053,'Invalid road list.',1;

-- Filter by projected envelope before exact STDistance. Keep a sub-micrometre
-- guard for floating-point boundaries. The circle test alone determines inclusion.
DECLARE @east float=457447.93+@x,@north float=3854994.90-@y;
DECLARE @center geometry=geometry::Point(@east,@north,4547);
SELECT id,CASE WHEN @radius>0 THEN geom.STDistance(@center) END AS meters
INTO #matches
FROM #patrol_catalog
WHERE (@radius=0 OR (east BETWEEN @east-@radius-1e-7 AND @east+@radius+1e-7
                 AND north BETWEEN @north-@radius-1e-7 AND @north+@radius+1e-7))
  AND (@keyword=N'' OR CHARINDEX(@keyword,id)>0
       OR CHARINDEX(@keyword,kind)>0 OR CHARINDEX(@keyword,model)>0);
IF @radius>0 DELETE FROM #matches WHERE meters>@radius OR meters IS NULL;

-- The alternate route (-1) is only used by the comparison dialog.
SELECT l.plan_id,SUM(e.length_m) AS length_m INTO #cost FROM @legs l
JOIN #patrol_road e ON e.road=l.road WHERE l.plan_id>=0 GROUP BY l.plan_id;
-- Only the current route needs exact distances for *uncovered* devices.
-- Other routes use the bounded index, including devices exactly on the boundary.
SELECT 0 AS plan_id,d.device_id,MIN(d.meters) AS distance_m
INTO #reach
FROM (SELECT DISTINCT road FROM @legs WHERE plan_id=0) roads
JOIN #patrol_distance d ON d.road=roads.road
GROUP BY d.device_id
UNION ALL
SELECT roads.plan_id,d.device_id,MIN(d.meters)
FROM (SELECT DISTINCT plan_id,road FROM @legs WHERE plan_id>0) roads
JOIN #patrol_distance d ON d.road=roads.road
WHERE d.meters<=100 AND d.meters<=@limit
GROUP BY roads.plan_id,d.device_id;
CREATE UNIQUE CLUSTERED INDEX ix_reach ON #reach(device_id,plan_id);
DECLARE @base float=(SELECT length_m FROM #cost WHERE plan_id=0),
 @covered int=(SELECT COUNT(*) FROM #reach WHERE plan_id=0 AND distance_m<=@limit);

-- Counts refer to the entire map even when the search matches a single device.
WITH stats AS (
 SELECT a.plan_id,COUNT(*) AS hits,
        @covered-SUM(CASE WHEN b.distance_m<=@limit THEN 1 ELSE 0 END) AS lost
 FROM #reach a JOIN #reach b ON a.device_id=b.device_id AND b.plan_id=0
 WHERE a.plan_id>0 GROUP BY a.plan_id
), choices AS (
 SELECT r.device_id,r.plan_id AS stopId,r.distance_m AS afterMeters,c.length_m-@base AS extraMeters,
        s.lost,s.hits-@covered+s.lost AS gained,
        ROW_NUMBER() OVER (PARTITION BY r.device_id ORDER BY c.length_m,s.lost,s.hits DESC,r.plan_id) AS choice
 FROM #reach r JOIN #cost c ON c.plan_id=r.plan_id JOIN stats s ON s.plan_id=r.plan_id
 JOIN #reach cur ON cur.device_id=r.device_id AND cur.plan_id=0
 JOIN #matches m ON m.id=r.device_id
 WHERE r.plan_id>0 AND cur.distance_m>@limit
)
SELECT m.id,m.meters,cur.distance_m AS currentMeters,alt.stopId,alt.afterMeters,
       alt.extraMeters,alt.lost,alt.gained,
       CASE WHEN alt.stopId IS NOT NULL THEN 0 ELSE 1 END AS priority
INTO #options
FROM #matches m LEFT JOIN #reach cur ON cur.device_id=m.id AND cur.plan_id=0
LEFT JOIN choices alt ON alt.device_id=m.id AND alt.choice=1
WHERE @scope='all' OR (@scope='gap' AND cur.distance_m>@limit)
 OR (@scope='ready' AND alt.stopId IS NOT NULL) OR (@scope='covered' AND cur.distance_m<=@limit);

SELECT (SELECT COUNT(*) FROM #options) AS total,@covered AS covered,
 (SELECT COUNT(*) FROM #patrol_site) AS sites,
 JSON_QUERY((
   SELECT p.id,d.kind,d.model,d.height,d.east,d.north,d.x,d.y,p.meters,
          p.currentMeters,p.stopId,p.afterMeters,p.extraMeters,p.lost,p.gained
   FROM (SELECT * FROM #options
         ORDER BY meters,priority,extraMeters,id
         OFFSET (@page-1)*8 ROWS FETCH NEXT 8 ROWS ONLY) p
   JOIN #patrol_catalog d ON d.id=p.id
   ORDER BY p.meters,p.priority,p.extraMeters,p.id FOR JSON PATH
 )) AS rows
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
