-- 统计、分组筛选、连接、嵌套查询及集合差
SELECT COUNT(*) AS devices,COUNT(model_name) AS with_model,MIN(height_m) AS lowest_m,
       MAX(height_m) AS highest_m,AVG(height_m) AS mean_m FROM dbo.v_device;
SELECT i.label,COUNT(*) AS devices FROM dbo.indicator i
JOIN dbo.device_indicator b ON b.indicator_id=i.indicator_id
GROUP BY i.label HAVING COUNT(*)>=10 ORDER BY devices DESC,i.label;
SELECT device_id,kind FROM dbo.device WHERE model_id IS NULL ORDER BY device_id;
SELECT device_id,model_name FROM dbo.v_device WHERE model_name=N'TANK_005' ORDER BY source_seq;
SELECT COUNT(*) AS both_gases FROM (
    SELECT device_id FROM dbo.device_indicator b JOIN dbo.indicator i ON i.indicator_id=b.indicator_id
    WHERE label IN ('CH4(%LEL)','CO(ppm)')
    GROUP BY device_id HAVING COUNT(*)=2
) matched;
SELECT COUNT(*) AS no_device FROM dbo.model m
WHERE NOT EXISTS (SELECT 1 FROM dbo.device d WHERE d.model_id=m.model_id);
SELECT device_id FROM dbo.device EXCEPT SELECT device_id FROM dbo.installation;
