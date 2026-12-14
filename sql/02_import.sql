-- 四个 nvarchar(max) 参数由运行程序绑定。仅解析本次快照中的单环矩形、点和折线。
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF EXISTS (
    SELECT 1 FROM (VALUES (@models),(@devices),(@nodes),(@edges)) AS s(doc)
    WHERE ISNULL(JSON_VALUE(doc,'$.crs.properties.name'),'')<>'urn:ogc:def:crs:EPSG::4547'
) THROW 51001, N'空间参考必须为 EPSG:4547', 1;

INSERT dbo.model(model_id,model_name,geom)
SELECT CONVERT(int,f.[key])+1, JSON_VALUE(f.value,'$.properties.name'),
       geometry::STGeomFromText(CONCAT('POLYGON((',g.vertices,'))'),4547)
FROM OPENJSON(@models,'$.features') f
CROSS APPLY (
    SELECT STRING_AGG(CONCAT(JSON_VALUE(v.value,'$[0]'),' ',JSON_VALUE(v.value,'$[1]')),',')
           WITHIN GROUP (ORDER BY CONVERT(int,v.[key])) AS vertices
    FROM OPENJSON(f.value,'$.geometry.coordinates[0]') v
) g
WHERE JSON_VALUE(f.value,'$.geometry.type')='Polygon';

SELECT CONVERT(int,f.[key])+1 AS seq, d.*
INTO #points
FROM OPENJSON(@devices,'$.features') f
CROSS APPLY OPENJSON(f.value) WITH (
    device_id nvarchar(64) '$.properties.SensorID',
    kind nvarchar(64) '$.properties.SensorModel',
    model_name nvarchar(160) '$.properties.ModelName',
    observed nvarchar(300) '$.properties.ObservedProps',
    height_m decimal(12,4) '$.properties.InstallHeight',
    radius_m decimal(12,4) '$.properties.CoverageRadius',
    x float '$.geometry.coordinates[0]', y float '$.geometry.coordinates[1]'
) d WHERE JSON_VALUE(f.value,'$.geometry.type')='Point';

INSERT dbo.device(device_id,kind,model_id)
SELECT d.device_id,d.kind,m.model_id
FROM #points d LEFT JOIN dbo.model m ON m.model_name=NULLIF(d.model_name,'');
INSERT dbo.installation(device_id,source_seq,height_m,radius_m,geom)
SELECT device_id,seq,height_m,radius_m,geometry::Point(x,y,4547) FROM #points;

-- 先保护 m/s 中的斜杠，避免将风速单位拆成两个监测项目。
SELECT p.device_id,REPLACE(TRIM(t.value),N'm∕s',N'm/s') AS label
INTO #items
FROM #points p CROSS APPLY STRING_SPLIT(REPLACE(p.observed,N'm/s',N'm∕s'),'/') t
WHERE TRIM(t.value)<>'';
INSERT dbo.indicator(label) SELECT DISTINCT label FROM #items;
INSERT dbo.device_indicator(device_id,indicator_id)
SELECT s.device_id,i.indicator_id FROM #items s JOIN dbo.indicator i ON s.label=i.label;

INSERT dbo.road_node(node_id,geom)
SELECT JSON_VALUE(value,'$.properties.id'),
       geometry::Point(CONVERT(float,JSON_VALUE(value,'$.geometry.coordinates[0]')),
                       CONVERT(float,JSON_VALUE(value,'$.geometry.coordinates[1]')),4547)
FROM OPENJSON(@nodes,'$.features') WHERE JSON_VALUE(value,'$.geometry.type')='Point';

INSERT dbo.road_edge(edge_id,from_node,to_node,length_m,geom)
SELECT JSON_VALUE(f.value,'$.properties.id'),JSON_VALUE(f.value,'$.properties.fromNode'),
       JSON_VALUE(f.value,'$.properties.toNode'),CONVERT(float,JSON_VALUE(f.value,'$.properties.length_m')),
       geometry::STGeomFromText(CONCAT('LINESTRING(',g.vertices,')'),4547)
FROM OPENJSON(@edges,'$.features') f
CROSS APPLY (
    SELECT STRING_AGG(CONCAT(JSON_VALUE(v.value,'$[0]'),' ',JSON_VALUE(v.value,'$[1]')),',')
           WITHIN GROUP (ORDER BY CONVERT(int,v.[key])) AS vertices
    FROM OPENJSON(f.value,'$.geometry.coordinates') v
) g WHERE JSON_VALUE(f.value,'$.geometry.type')='LineString';

IF (SELECT COUNT(*) FROM dbo.model)<>10286 OR (SELECT COUNT(*) FROM dbo.device)<>1072
   OR (SELECT COUNT(*) FROM dbo.device_indicator)<>3301 OR (SELECT COUNT(*) FROM dbo.indicator)<>13
   OR (SELECT COUNT(*) FROM dbo.road_node)<>69 OR (SELECT COUNT(*) FROM dbo.road_edge)<>93
    THROW 51002,N'源数据规模不符，撤销导入',1;
COMMIT;
