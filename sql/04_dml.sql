-- 手工录入、查询、更新、删除一个虚拟点，事务最后回滚。
SET XACT_ABORT ON;
BEGIN TRANSACTION;
INSERT dbo.device(device_id,kind) VALUES (N'LAB-DEMO',N'课堂演示点');
INSERT dbo.installation(device_id,source_seq,height_m,radius_m,geom)
VALUES (N'LAB-DEMO',20001,1.5,10,geometry::Point(458010,3854820,4547));
SELECT device_id,geom.STAsText() AS wkt,radius_m FROM dbo.v_device WHERE device_id=N'LAB-DEMO';
UPDATE dbo.installation SET radius_m=15,geom=geometry::Point(458015,3854825,4547)
WHERE device_id=N'LAB-DEMO';
SELECT device_id,geom.STAsText() AS wkt,radius_m FROM dbo.v_device WHERE device_id=N'LAB-DEMO';
DELETE dbo.device WHERE device_id=N'LAB-DEMO';
SELECT COUNT(*) AS remaining FROM dbo.installation WHERE device_id=N'LAB-DEMO';
ROLLBACK;
