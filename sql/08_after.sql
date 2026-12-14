-- C 与 B 保持同一语句；D 为明确指定空间索引的补充对照。
DECLARE @q geometry=geometry::Point(458012.818,3854827.461,4547);
SELECT TOP (8) device_id,source_seq,geom.STDistance(@q) AS distance_m
FROM dbo.installation
WHERE geom.STDistance(@q)<=24
ORDER BY geom.STDistance(@q),source_seq;

SELECT TOP (8) device_id,source_seq,geom.STDistance(@q) AS distance_m
FROM dbo.installation WITH (INDEX(sx_position))
WHERE geom.STDistance(@q)<=24
ORDER BY geom.STDistance(@q),source_seq;
