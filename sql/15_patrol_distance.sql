-- One immutable snapshot per LocalDB connection. The model's Y axis points south.
-- Model anchor (457527.93,3854574.90) maps to pixel-independent metres (80,420).
SELECT i.device_id, i.geom.STX - 457447.93 AS x, 3854994.90 - i.geom.STY AS y,
       geometry::Point(i.geom.STX - 457447.93,3854994.90 - i.geom.STY,0) AS geom
INTO #patrol_site
FROM dbo.installation i
WHERE i.geom.STX BETWEEN 457447.93 AND 458447.93
  AND i.geom.STY BETWEEN 3854454.90 AND 3854994.90;
CREATE UNIQUE CLUSTERED INDEX ix_patrol_site ON #patrol_site(device_id);

-- Keep separate equipment at the same XY. Cache exact distances, never rounded display values.
SELECT CAST(RIGHT(e.id,3) AS int) AS road,s.device_id,e.shape.STDistance(s.geom) AS meters
INTO #patrol_distance
FROM dbo.patrol_edge e CROSS JOIN #patrol_site s;
CREATE UNIQUE CLUSTERED INDEX ix_patrol_distance ON #patrol_distance(road,device_id);

IF (SELECT COUNT(*) FROM #patrol_site)<>1062 OR
   (SELECT COUNT(meters) FROM #patrol_distance)<>48852
    THROW 51050,'Unexpected patrol registration or device count.',1;

SELECT (SELECT COUNT(*) FROM dbo.installation) AS installations,
       (SELECT COUNT(*) FROM #patrol_site) AS in_map,COUNT(*) AS road_device_pairs,
       SUM(CASE WHEN meters<=25 THEN 1 ELSE 0 END) AS pairs_within_25m
FROM #patrol_distance;
