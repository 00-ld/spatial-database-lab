-- @plans is a bounded JSON object of route numbers and ordered arrays of road IDs.
-- 0 = current, -1 = alternate order, positive = additional stop. All distances come from SQL.
SET NOCOUNT ON;
IF ISJSON(@plans)<>1 OR LEFT(@plans,1)<>'{' OR @radius NOT IN (10,25,50,100) OR @page NOT BETWEEN 1 AND 134
   OR @scope NOT IN ('missed','covered','shared','only','lost')
    THROW 51051,'Invalid coverage parameters.',1;
-- Parse each array once. Retain repeated roads for distance travelled.
DECLARE @routes TABLE (plan_id int, legs nvarchar(max), kind int);
INSERT @routes
SELECT TRY_CONVERT(int,NULLIF([key],N'')),value,[type] FROM OPENJSON(@plans);
IF (SELECT COUNT(*) FROM @routes)>36
   OR EXISTS (SELECT 1 FROM @routes WHERE kind<>4 OR plan_id IS NULL OR plan_id NOT BETWEEN -1 AND 34)
   OR EXISTS (SELECT 1 FROM @routes GROUP BY plan_id HAVING COUNT(*)>1)
    THROW 51051,'Invalid route list.',1;

DECLARE @legs TABLE (plan_id int,road int);
INSERT @legs
SELECT p.plan_id,CASE WHEN r.[type]=2 THEN TRY_CONVERT(int,r.value) END
FROM @routes p OUTER APPLY OPENJSON(p.legs) r;
IF NOT EXISTS(SELECT 1 FROM @legs WHERE plan_id=0)
   OR NOT EXISTS(SELECT 1 FROM @legs WHERE plan_id=-1)
   OR EXISTS(SELECT 1 FROM @legs WHERE road IS NULL OR road NOT BETWEEN 1 AND 46)
   OR EXISTS(SELECT 1 FROM @legs GROUP BY plan_id HAVING COUNT(*)>231)
    THROW 51051,'Invalid road list.',1;

-- A repeated traversal adds mileage but cannot count the same device twice.
DECLARE @cost TABLE (plan_id int PRIMARY KEY, meters float);
INSERT @cost
SELECT l.plan_id,SUM(e.length_m)
FROM @legs l JOIN #patrol_road e ON e.road=l.road
GROUP BY l.plan_id;

-- Only the current route needs exact distances for *uncovered* devices.
-- Other routes use the bounded index, including devices exactly on the boundary.
SELECT 0 AS plan_id,d.device_id,MIN(d.meters) AS meters
INTO #nearest
FROM (SELECT DISTINCT road FROM @legs WHERE plan_id=0) roads
JOIN #patrol_distance d ON d.road=roads.road
GROUP BY d.device_id
UNION ALL
SELECT roads.plan_id,d.device_id,MIN(d.meters)
FROM (SELECT DISTINCT plan_id,road FROM @legs WHERE plan_id<>0) roads
JOIN #patrol_distance d ON d.road=roads.road
WHERE d.meters<=100 AND d.meters<=@radius
GROUP BY roads.plan_id,d.device_id;
CREATE UNIQUE CLUSTERED INDEX ix_nearest ON #nearest(plan_id,device_id);

DECLARE @total int=(SELECT COUNT(*) FROM #patrol_site),
        @covered int=(SELECT COUNT(*) FROM #nearest WHERE plan_id=0 AND meters<=@radius),
        @alternate int=(SELECT COUNT(*) FROM #nearest WHERE plan_id=-1),
        @length float=(SELECT meters FROM @cost WHERE plan_id=0);
-- The comparison and suggestion need only identity, distance and set membership.
SELECT n.device_id,n.meters,
       CASE WHEN a.device_id IS NULL THEN 0 ELSE 1 END AS on_alternate
INTO #devices
FROM #nearest n LEFT JOIN #nearest a ON a.plan_id=-1 AND a.device_id=n.device_id
WHERE n.plan_id=0;
DECLARE @lost int=(SELECT COUNT(*) FROM #devices WHERE meters>@radius AND on_alternate=1);

SELECT @total AS total,@covered AS covered,@alternate AS alternate,@lost AS lost,
       (SELECT COUNT(*) FROM dbo.installation)-@total AS outside,
       JSON_QUERY((
         SELECT TOP (1) n.plan_id AS stop,COUNT(*)-@covered AS net,
                SUM(CASE WHEN d.meters>@radius THEN 1 ELSE 0 END) AS gained,
                @covered-SUM(CASE WHEN d.meters<=@radius THEN 1 ELSE 0 END) AS dropped,
                ROUND(c.meters-@length,1) AS extraMeters
         FROM #nearest n JOIN #devices d ON d.device_id=n.device_id
         JOIN @cost c ON c.plan_id=n.plan_id WHERE n.plan_id>0
         GROUP BY n.plan_id,c.meters HAVING COUNT(*)>@covered
         ORDER BY COUNT(*) DESC,c.meters,n.plan_id
         FOR JSON PATH,WITHOUT_ARRAY_WRAPPER
       )) AS suggestion,
       JSON_QUERY((
         -- Fetch presentation fields only for the selected page. Preserve the
         -- unrounded sort key on both sides of the one-to-one lookups.
         SELECT p.device_id AS id,d.kind,m.model_name AS model,ROUND(p.meters,2) AS meters,
                ROUND(s.x,3) AS x,ROUND(s.y,3) AS y
         FROM (
             SELECT device_id,meters
             FROM #devices
             WHERE (@scope='covered' AND meters<=@radius)
                OR (@scope='missed' AND meters>@radius)
                OR (@scope='shared' AND meters<=@radius AND on_alternate=1)
                OR (@scope='only' AND meters<=@radius AND on_alternate=0)
                OR (@scope='lost' AND meters>@radius AND on_alternate=1)
             ORDER BY meters,device_id OFFSET ((@page-1)*8) ROWS FETCH NEXT 8 ROWS ONLY
         ) p
         JOIN #patrol_site s ON s.device_id=p.device_id
         JOIN dbo.device d ON d.device_id=p.device_id
         LEFT JOIN dbo.model m ON m.model_id=d.model_id
         ORDER BY p.meters,p.device_id
         FOR JSON PATH
       )) AS devices
FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
