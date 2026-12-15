-- Return the complete bounded topology. Routing needs every adjacent edge.
SELECT JSON_QUERY((SELECT TOP (34) id,geom.STX AS x,geom.STY AS y
                   FROM dbo.patrol_node ORDER BY id FOR JSON PATH)) AS nodes,
       JSON_QUERY((SELECT TOP (46) id,source_id AS [from],target_id AS [to],
                          shape.STLength() AS lengthMeters,JSON_QUERY(vertices) AS points
                   FROM dbo.patrol_edge ORDER BY id FOR JSON PATH)) AS edges
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
