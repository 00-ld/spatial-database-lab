-- A 先取最近 8 台，后筛半径。B 先筛半径，后取最近 8 台。
DECLARE @q geometry=geometry::Point(458012.818,3854827.461,4547);
SELECT * FROM (
    SELECT TOP (8) device_id,source_seq,geom.STDistance(@q) AS distance_m
    FROM dbo.installation ORDER BY geom.STDistance(@q),source_seq
) AS nearest WHERE distance_m<=24 ORDER BY distance_m,source_seq;

SELECT TOP (8) device_id,source_seq,geom.STDistance(@q) AS distance_m
FROM dbo.installation
WHERE geom.STDistance(@q)<=24
ORDER BY geom.STDistance(@q),source_seq;
