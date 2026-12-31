-- The raw EPSG:4547 network is independent of the registered patrol map.
-- Keep the exact nearest-node rule, including ties and the 200 m cutoff.
SELECT from_node,to_node,edge_id,length_m INTO #route_arc FROM dbo.road_edge
UNION ALL
SELECT to_node,from_node,edge_id,length_m FROM dbo.road_edge;
CREATE INDEX ix_route_from ON #route_arc(from_node);

SELECT i.device_id,n.node_id,n.access_m
INTO #route_access
FROM dbo.installation AS i
CROSS APPLY (
    SELECT TOP (1) r.node_id,r.geom.STDistance(i.geom) AS access_m
    FROM dbo.road_node AS r
    ORDER BY r.geom.STDistance(i.geom),r.node_id
) AS n
WHERE n.access_m<=200.0;
CREATE UNIQUE CLUSTERED INDEX ix_route_access ON #route_access(node_id,access_m,device_id);

SELECT COUNT(*) AS eligible_devices,COUNT(DISTINCT node_id) AS access_nodes,
       (SELECT COUNT(*) FROM #route_arc) AS directed_arcs
FROM #route_access;
