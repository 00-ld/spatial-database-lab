-- One immutable snapshot per LocalDB connection. The model's Y axis points south.
-- Model anchor (457527.93,3854574.90) maps to pixel-independent metres (80,420).
SELECT i.device_id, i.geom.STX - 457447.93 AS x, 3854994.90 - i.geom.STY AS y,
       geometry::Point(i.geom.STX - 457447.93,3854994.90 - i.geom.STY,0) AS geom
INTO #patrol_site
FROM dbo.installation i
WHERE i.geom.STX BETWEEN 457447.93 AND 458447.93
  AND i.geom.STY BETWEEN 3854454.90 AND 3854994.90;
CREATE UNIQUE CLUSTERED INDEX ix_patrol_site ON #patrol_site(device_id);

-- Keep every installation searchable, including the ten outside the patrol map.
-- SQL Server decodes the XY values and joins the model name once per snapshot.
SELECT i.device_id AS id,d.kind,m.model_name AS model,i.height_m AS height,
       i.geom.STX AS east,i.geom.STY AS north,s.x,s.y,i.geom
INTO #patrol_catalog
FROM dbo.installation i JOIN dbo.device d ON d.device_id=i.device_id
LEFT JOIN dbo.model m ON m.model_id=d.model_id
LEFT JOIN #patrol_site s ON s.device_id=i.device_id;
CREATE UNIQUE CLUSTERED INDEX ix_patrol_catalog ON #patrol_catalog(id);

-- Planning estimates per inspection, in seconds. These are configurable
-- examples for this session, not measured durations or times spent driving.
CREATE TABLE #patrol_service (
    kind nvarchar(64) COLLATE DATABASE_DEFAULT NOT NULL PRIMARY KEY,
    service_seconds int NOT NULL CHECK (service_seconds > 0)
);
INSERT INTO #patrol_service (kind,service_seconds) VALUES
    (N'fixed-gas-low',120), (N'fixed-gas-high',120), (N'flame-thermal',180),
    (N'ptz-camera',180), (N'sound-light-alarm',120),
    (N'edge-gateway',240), (N'weather-station',240);

-- A new type must have a duration before it can be used in a plan.
IF EXISTS (SELECT 1 FROM #patrol_catalog AS c
           WHERE NOT EXISTS (SELECT 1 FROM #patrol_service AS s WHERE s.kind=c.kind))
    THROW 51057,'Missing service duration for an installed device type.',1;

-- Materialize geometry-derived lengths once, in the same session as the distances.
-- A valid graph has exactly one row for each road number accepted by the API.
CREATE TABLE #patrol_road (
    road int NOT NULL PRIMARY KEY CLUSTERED CHECK (road BETWEEN 1 AND 46),
    edge_id varchar(12) COLLATE DATABASE_DEFAULT NOT NULL UNIQUE,
    length_m float NOT NULL CHECK (length_m > 0)
);
INSERT INTO #patrol_road (road,edge_id,length_m)
SELECT CONVERT(int,RIGHT(e.id,3)),e.id,e.shape.STLength()
FROM dbo.patrol_edge e;
IF @@ROWCOUNT<>46
    THROW 51050,'Incomplete patrol road snapshot.',1;

-- Keep separate equipment at the same XY. Cache exact distances, never rounded display values.
SELECT r.road,s.device_id,e.shape.STDistance(s.geom) AS meters
INTO #patrol_distance
FROM #patrol_road r JOIN dbo.patrol_edge e ON e.id=r.edge_id
CROSS JOIN #patrol_site s;
CREATE UNIQUE CLUSTERED INDEX ix_patrol_distance ON #patrol_distance(road,device_id);

-- All comparison radii are <= 100 m. The clustered key already includes device_id.
CREATE NONCLUSTERED INDEX ix_patrol_near ON #patrol_distance(road,meters)
WHERE meters<=100;

-- Target planning looks up roads by device rather than devices by road.
-- The clustered key supplies road, so this index covers the candidate query.
CREATE NONCLUSTERED INDEX ix_patrol_target ON #patrol_distance(device_id,meters)
WHERE meters<=100;

IF (SELECT COUNT(*) FROM #patrol_site)<>1062 OR
   (SELECT COUNT(meters) FROM #patrol_distance)<>48852
    THROW 51050,'Unexpected patrol registration or device count.',1;

SELECT (SELECT COUNT(*) FROM dbo.installation) AS installations,
       (SELECT COUNT(*) FROM #patrol_site) AS in_map,COUNT(*) AS road_device_pairs,
       SUM(CASE WHEN meters<=25 THEN 1 ELSE 0 END) AS pairs_within_25m
FROM #patrol_distance;
