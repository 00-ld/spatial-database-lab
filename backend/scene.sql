-- Fixed snapshot: 728 samples per frame and at most 1,062 in-map installations.
-- Treat height_m and z_m as metres above the same model reference plane.
DECLARE @east decimal(12,4), @north decimal(12,4), @z decimal(12,4);
SELECT @east=x_m, @north=y_m, @z=z_m FROM dbo.flow_point WHERE point_id=@point;
IF @z IS NULL THROW 51056, 'Unknown flow point', 1;

;WITH sites AS (
    SELECT id, kind, CAST(east AS decimal(12,4)) AS x,
           CAST(north AS decimal(12,4)) AS y, height AS z
    FROM #patrol_catalog WHERE x IS NOT NULL
), candidates AS (
    SELECT id, x-@east AS dx, y-@north AS dy, z-@z AS dz
    FROM sites
    WHERE x BETWEEN @east-@radius AND @east+@radius
      AND y BETWEEN @north-@radius AND @north+@radius
), distances AS (
    SELECT id, dx*dx+dy*dy AS planar2, dx*dx+dy*dy+dz*dz AS spatial2
    FROM candidates
)
SELECT @frame AS frame, @point AS point, @radius AS radius,
       (SELECT COUNT(*) FROM distances WHERE planar2<=@radius*@radius) AS planarCount,
       JSON_QUERY((SELECT p.point_id AS id,p.x_m AS x,p.y_m AS y,p.z_m AS z,v.u,v.v,v.w
                   FROM dbo.flow_point p JOIN dbo.flow_velocity v ON v.point_id=p.point_id
                   WHERE v.frame_no=@frame ORDER BY p.point_id FOR JSON PATH)) AS points,
       JSON_QUERY((SELECT id,kind,x,y,z FROM sites ORDER BY id FOR JSON PATH)) AS devices,
       JSON_QUERY(ISNULL((SELECT id,SQRT(spatial2) AS distance FROM distances
                   WHERE spatial2<=@radius*@radius ORDER BY spatial2,id FOR JSON PATH), N'[]')) AS nearby
FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
