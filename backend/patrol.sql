-- Route preview and plan totals use the same geometry-derived lengths.
SELECT JSON_QUERY((SELECT TOP (34) id,geom.STX AS x,geom.STY AS y
                   FROM dbo.patrol_node ORDER BY id FOR JSON PATH)) AS nodes,
       JSON_QUERY((SELECT TOP (46) e.id,e.source_id AS [from],e.target_id AS [to],
                          r.length_m AS lengthMeters,JSON_QUERY(e.vertices) AS points
                   FROM dbo.patrol_edge e JOIN #patrol_road r ON r.edge_id=e.id
                   ORDER BY e.id FOR JSON PATH)) AS edges
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
