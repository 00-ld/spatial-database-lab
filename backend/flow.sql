SELECT @frame AS frame,
       JSON_QUERY((SELECT p.point_id AS id,p.geom.STX AS x,p.geom.STY AS y,p.geom.Z AS z,
                          v.u,v.v,v.w
                   FROM dbo.flow_point p JOIN dbo.flow_velocity v ON v.point_id=p.point_id
                   WHERE v.frame_no=@frame ORDER BY p.point_id
                   FOR JSON PATH)) AS points,
       JSON_QUERY((SELECT scenario,hits,phase,median_us FROM #summary
                   ORDER BY scenario,phase DESC FOR JSON PATH)) AS timings
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
