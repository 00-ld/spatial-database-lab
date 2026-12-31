-- @frame tinyint, @height decimal(6,2) or NULL for all four levels.
-- The CHECK on flow_point makes these indexed values equivalent to the geometry's XYZ.
SELECT @frame AS frame,
       JSON_QUERY((SELECT p.point_id AS id,p.x_m AS x,p.y_m AS y,p.z_m AS z,
                          v.u,v.v,v.w
                   FROM dbo.flow_point p JOIN dbo.flow_velocity v ON v.point_id=p.point_id
                   WHERE v.frame_no=@frame
                     AND p.z_m BETWEEN ISNULL(@height,13) AND ISNULL(@height,44)
                   ORDER BY p.point_id
                   FOR JSON PATH)) AS points,
       JSON_QUERY((SELECT scenario,hits,phase,median_us FROM #summary
                   ORDER BY scenario,phase DESC FOR JSON PATH)) AS timings
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
