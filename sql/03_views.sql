CREATE VIEW dbo.v_device AS
SELECT d.device_id,d.kind,m.model_name,p.source_seq,p.height_m,p.radius_m,p.geom
FROM dbo.device d JOIN dbo.installation p ON p.device_id=d.device_id
LEFT JOIN dbo.model m ON d.model_id=m.model_id;
GO
CREATE VIEW dbo.v_road AS
SELECT e.edge_id,e.from_node,e.to_node,e.length_m,e.geom,
       e.geom.STStartPoint().STDistance(a.geom) AS start_error_m,
       e.geom.STEndPoint().STDistance(b.geom) AS end_error_m
FROM dbo.road_edge e JOIN dbo.road_node a ON e.from_node=a.node_id
JOIN dbo.road_node b ON e.to_node=b.node_id;
