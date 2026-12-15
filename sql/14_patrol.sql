-- Model metres with a downward Y axis. Keep separate from the EPSG:4547 road experiment.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
CREATE TABLE dbo.patrol_node (
    id varchar(12) PRIMARY KEY,
    geom geometry NOT NULL
);
CREATE TABLE dbo.patrol_edge (
    id varchar(12) PRIMARY KEY,
    source_id varchar(12) NOT NULL,
    target_id varchar(12) NOT NULL,
    shape geometry NOT NULL,
    vertices nvarchar(max) NOT NULL,
    source_length_m float NOT NULL,
    CHECK(source_id <> target_id)
);

INSERT dbo.patrol_node (id,geom)
SELECT id,geometry::Point(x,y,0)
FROM OPENJSON(@patrol, '$.nodes') WITH (id varchar(12), x float, y float);

INSERT dbo.patrol_edge(id,source_id,target_id,shape,vertices,source_length_m)
SELECT e.id,e.source_id,e.target_id,geometry::STGeomFromText(v.wkt,0),e.vertices,e.lengthMeters
FROM OPENJSON(@patrol,'$.edges') WITH (
    id varchar(12), source_id varchar(12) '$.from', target_id varchar(12) '$.to',
    vertices nvarchar(max) '$.points' AS JSON, lengthMeters float
) e
CROSS APPLY (
    SELECT CONCAT('LINESTRING (',STRING_AGG(CAST(CONCAT(p.x,' ',p.y) AS nvarchar(max)),',')
        WITHIN GROUP (ORDER BY CONVERT(int,j.[key])),')') AS wkt
    FROM OPENJSON(e.vertices) j
    CROSS APPLY OPENJSON(j.value) WITH (x decimal(12,5),y decimal(12,5)) p
) v;

IF (SELECT COUNT(*) FROM dbo.patrol_node) <> 34 OR (SELECT COUNT(*) FROM dbo.patrol_edge) <> 46
    THROW 51040, 'Unexpected patrol network size.', 1;
IF EXISTS (
    SELECT 1 FROM dbo.patrol_edge e
    LEFT JOIN dbo.patrol_node a ON a.id=e.source_id
    LEFT JOIN dbo.patrol_node b ON b.id=e.target_id
    WHERE a.id IS NULL OR b.id IS NULL OR e.shape.STIsValid()=0
       OR e.shape.STStartPoint().STEquals(a.geom)=0 OR e.shape.STEndPoint().STEquals(b.geom)=0
       OR e.shape.STLength()<=0 OR ABS(e.shape.STLength()-e.source_length_m)>0.001
)
    THROW 51041, 'Invalid patrol road endpoint or length.', 1;
COMMIT TRANSACTION;

SELECT (SELECT COUNT(*) FROM dbo.patrol_node) AS nodes, COUNT(*) AS edges,
       SUM(shape.STLength()) AS network_m, MAX(ABS(shape.STLength()-source_length_m)) AS max_error_m
FROM dbo.patrol_edge;
