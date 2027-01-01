-- One row per requested device, in selection order. The route solver needs every
-- eligible road, including alternatives to the geometrically nearest road.
SET NOCOUNT ON;
IF @radius IS NULL OR @radius NOT IN (10,25,50,100)
    THROW 51054,'Invalid target radius.',1;

-- No keyword: list each installation within reach of at least one road once.
-- A closed road or a disconnected start can still make the task infeasible.
IF @page IS NOT NULL
BEGIN
    IF @ids IS NOT NULL OR @page NOT BETWEEN 1 AND 134
        THROW 51054,'Invalid target list.',1;
    DECLARE @eligible TABLE (id nvarchar(64) PRIMARY KEY);
    INSERT @eligible
    SELECT DISTINCT device_id FROM #patrol_distance WHERE meters<=100 AND meters<=@radius;

    SELECT (SELECT COUNT(*) FROM @eligible) AS total,
           JSON_QUERY(ISNULL((
               SELECT c.id,c.kind,c.model,c.x,c.y
               FROM (SELECT id FROM @eligible ORDER BY id
                     OFFSET (@page-1)*8 ROWS FETCH NEXT 8 ROWS ONLY) AS p
               JOIN #patrol_catalog AS c ON c.id=p.id
               ORDER BY p.id FOR JSON PATH
           ),N'[]')) AS rows
    FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
    RETURN;
END;

IF @ids IS NULL OR DATALENGTH(@ids)>2048 OR ISJSON(@ids)<>1
   OR LEFT(LTRIM(@ids),1)<>N'['
    THROW 51054,'Invalid target request.',1;

DECLARE @selection TABLE (seq int PRIMARY KEY, id nvarchar(64) NULL);
INSERT @selection
SELECT CONVERT(int,[key]),
       CASE WHEN [type]=1 AND DATALENGTH(value) BETWEEN 2 AND 128
                  AND value COLLATE Latin1_General_100_BIN2 NOT LIKE N'%[^-A-Za-z0-9_]%'
            THEN UPPER(value) END
FROM OPENJSON(@ids);

IF (SELECT COUNT(*) FROM @selection) NOT BETWEEN 1 AND 8
    THROW 51054,'Expected one to eight IDs.',1;
IF EXISTS (SELECT 1 FROM @selection WHERE id IS NULL)
    THROW 51054,'Invalid device ID.',1;
IF EXISTS (SELECT 1 FROM @selection GROUP BY id HAVING COUNT(*)>1)
    THROW 51054,'Repeated device ID.',1;

-- Retain unknown IDs (no kind) and off-map installations (no local XY). Neither
-- has candidate roads. Only the display layer may round the stored distances.
SELECT s.id,c.kind,c.x,c.y,
       JSON_QUERY(ISNULL((
           SELECT d.road,d.meters
           FROM #patrol_distance AS d
           WHERE d.device_id=c.id AND d.meters<=100 AND d.meters<=@radius
           ORDER BY d.meters,d.road
           FOR JSON PATH
       ),N'[]')) AS roads
FROM @selection AS s LEFT JOIN #patrol_catalog AS c ON c.id=s.id
ORDER BY s.seq
FOR JSON PATH,ROOT('targets');
