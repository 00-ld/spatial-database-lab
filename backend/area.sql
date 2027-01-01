-- Select installations in an inclusive rectangle, in map metres (Y grows south).
-- Radius limits candidate roads, never the set of devices the operator selected.
SET NOCOUNT ON;
IF @xmin IS NULL OR @xmax IS NULL OR @ymin IS NULL OR @ymax IS NULL
   OR @xmin<0 OR @xmax>1000 OR @ymin<0 OR @ymax>540
   OR @xmin>@xmax OR @ymin>@ymax
   OR @radius IS NULL OR @radius NOT IN (10,25,50,100)
    THROW 51055,'Invalid patrol area or radius.',1;

-- #patrol_catalog stores the local coordinates derived from installation.geom.
-- The radius predicate also includes the constant bound of ix_patrol_target.
-- Return every qualifying road in distance order, keeping tied roads and sites.
SELECT JSON_QUERY(ISNULL((
    SELECT c.id,c.kind,c.x,c.y,COALESCE(h.service_seconds,s.service_seconds) AS serviceSeconds,
           h.history_count AS historyCount,
           JSON_QUERY(ISNULL((
               SELECT d.road,d.meters
               FROM #patrol_distance AS d
               WHERE d.device_id=c.id AND d.meters<=100 AND d.meters<=@radius
               ORDER BY d.meters,d.road
               FOR JSON PATH
           ),N'[]')) AS roads
    FROM #patrol_catalog AS c
    JOIN #patrol_service AS s ON s.kind=c.kind
    LEFT JOIN #inspection_cost AS h ON h.device_id=c.id
    WHERE c.x BETWEEN @xmin AND @xmax AND c.y BETWEEN @ymin AND @ymax
    ORDER BY c.id
    FOR JSON PATH
),N'[]')) AS targets
FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
