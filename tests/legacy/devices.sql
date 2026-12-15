-- 按编号或模型名查找检修点，优先给出编号完全匹配的设备。
SELECT device_id, model_name, kind, geom.STX AS x, geom.STY AS y
FROM dbo.v_device
WHERE CHARINDEX(@keyword,device_id)>0 OR CHARINDEX(@keyword,model_name)>0
ORDER BY CASE WHEN device_id=@keyword THEN 0 ELSE 1 END, device_id
OFFSET @offset ROWS FETCH NEXT 12 ROWS ONLY
FOR JSON PATH;
