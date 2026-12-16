IF @page NOT BETWEEN 1 AND 134 OR @radius NOT IN (0,25,50,100,200)
   OR @x NOT BETWEEN 0 AND 1000 OR @y NOT BETWEEN 0 AND 540
    THROW 51053,'Invalid device search.',1;
DECLARE @center geometry=geometry::Point(457447.93+@x,3854994.90-@y,4547);
SELECT d.device_id AS id,d.kind,m.model_name AS model,i.height_m AS height,
       i.geom.STX AS east,i.geom.STY AS north,s.x,s.y,
       CASE WHEN @radius>0 THEN i.geom.STDistance(@center) END AS meters
INTO #matches
FROM dbo.installation i JOIN dbo.device d ON i.device_id=d.device_id
LEFT JOIN dbo.model m ON m.model_id=d.model_id
LEFT JOIN #patrol_site s ON s.device_id=d.device_id
WHERE (@radius=0 OR i.geom.STDistance(@center)<=@radius)
  AND (@keyword=N'' OR CHARINDEX(@keyword,d.device_id)>0
       OR CHARINDEX(@keyword,d.kind)>0 OR CHARINDEX(@keyword,m.model_name)>0)
OPTION(RECOMPILE);

-- One row per device and candidate. Repeated traversals count only towards mileage.
IF @scope NOT IN ('all','gap','ready','covered') OR @limit NOT IN (10,25,50,100)
   OR ISJSON(@plans)<>1 OR (SELECT COUNT(*) FROM OPENJSON(@plans))>36
   OR EXISTS (SELECT 1 FROM OPENJSON(@plans) WHERE [type]<>4 OR TRY_CONVERT(int,[key]) IS NULL OR TRY_CONVERT(int,[key]) NOT BETWEEN -1 AND 34)
    THROW 51053,'Invalid route parameters.',1;
SELECT CONVERT(int,p.[key]) AS plan_id,TRY_CONVERT(int,r.value) AS road
INTO #legs FROM OPENJSON(@plans) p CROSS APPLY OPENJSON(p.value) r WHERE p.[key]<>'-1';
IF EXISTS(SELECT 1 FROM #legs WHERE road IS NULL OR road NOT BETWEEN 1 AND 46)
 OR (@plans<>N'{}' AND NOT EXISTS(SELECT 1 FROM #legs WHERE plan_id=0))
    THROW 51053,'Invalid route roads.',1;
SELECT l.plan_id,SUM(e.shape.STLength()) AS length_m INTO #cost FROM #legs l
JOIN dbo.patrol_edge e ON CAST(RIGHT(e.id,3) AS int)=l.road GROUP BY l.plan_id;
SELECT r.plan_id,d.device_id,MIN(d.meters) AS distance_m INTO #reach
FROM (SELECT DISTINCT plan_id,road FROM #legs) r
JOIN #patrol_distance d ON d.road=r.road
WHERE r.plan_id=0 OR d.meters<=@limit GROUP BY r.plan_id,d.device_id;
CREATE UNIQUE CLUSTERED INDEX ix_reach ON #reach(device_id,plan_id);
DECLARE @base float=(SELECT length_m FROM #cost WHERE plan_id=0),
 @covered int=(SELECT COUNT(*) FROM #reach WHERE plan_id=0 AND distance_m<=@limit);
SELECT a.plan_id,COUNT(*) AS hits,
 @covered-SUM(CASE WHEN b.distance_m<=@limit THEN 1 ELSE 0 END) AS lost
INTO #stats FROM #reach a JOIN #reach b ON a.device_id=b.device_id AND b.plan_id=0
WHERE a.plan_id>0 GROUP BY a.plan_id;
SELECT m.*,cur.distance_m AS currentMeters,alt.* INTO #options
FROM #matches m LEFT JOIN #reach cur ON cur.device_id=m.id AND cur.plan_id=0
OUTER APPLY (
 SELECT TOP(1) r.plan_id AS stopId,r.distance_m AS afterMeters,c.length_m-@base AS extraMeters,
 s.lost,s.hits-@covered+s.lost AS gained
 FROM #reach r JOIN #cost c ON c.plan_id=r.plan_id JOIN #stats s ON s.plan_id=r.plan_id
 WHERE cur.distance_m>@limit AND r.device_id=m.id AND r.plan_id>0
 ORDER BY c.length_m,s.lost,s.hits DESC,r.plan_id
) alt
WHERE @scope='all' OR (@scope='gap' AND cur.distance_m>@limit)
 OR (@scope='ready' AND alt.stopId IS NOT NULL) OR (@scope='covered' AND cur.distance_m<=@limit);
SELECT (SELECT COUNT(*) FROM #options) AS total,@covered AS covered,
 (SELECT COUNT(*) FROM #patrol_site) AS sites,
 JSON_QUERY(COALESCE((SELECT * FROM #options ORDER BY meters,
 CASE WHEN stopId IS NOT NULL THEN 0 ELSE 1 END,extraMeters,id
 OFFSET (@page-1)*8 ROWS FETCH NEXT 8 ROWS ONLY FOR JSON PATH),N'[]')) AS rows
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
