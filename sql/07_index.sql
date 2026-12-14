-- 范围覆盖四份投影数据。SQL Server geometry 使用网格细分。
CREATE SPATIAL INDEX sx_position ON dbo.installation(geom)
USING GEOMETRY_AUTO_GRID WITH (BOUNDING_BOX=(456000,3853000,459000,3856000));
CREATE SPATIAL INDEX sx_model ON dbo.model(geom)
USING GEOMETRY_AUTO_GRID WITH (BOUNDING_BOX=(456000,3853000,459000,3856000));
CREATE SPATIAL INDEX sx_edge ON dbo.road_edge(geom)
USING GEOMETRY_AUTO_GRID WITH (BOUNDING_BOX=(456000,3853000,459000,3856000));
SELECT OBJECT_NAME(object_id) AS entity,name,type_desc FROM sys.indexes
WHERE OBJECT_NAME(object_id) IN ('device','installation','model','indicator','device_indicator','road_node','road_edge')
ORDER BY entity,name;
