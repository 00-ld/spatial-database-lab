SELECT p.device_id,p.kind,p.model_name,p.source_seq,p.geom.STSrid AS srid,
       p.geom.STAsText() AS wkt FROM dbo.v_device p ORDER BY p.source_seq;
