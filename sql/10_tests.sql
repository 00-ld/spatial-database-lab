SET XACT_ABORT ON;
IF (SELECT COUNT(*) FROM dbo.v_device)<>1072 OR (SELECT COUNT(*) FROM dbo.device WHERE model_id IS NULL)<>12
    THROW 51100,N'安装记录或空关联数量不正确',1;
IF NOT EXISTS (SELECT 1 FROM dbo.indicator WHERE label=N'风速(m/s)')
    THROW 51101,N'风速单位错误',1;
IF EXISTS (SELECT 1 FROM dbo.v_road WHERE start_error_m>0.001 OR end_error_m>0.001)
    THROW 51102,N'道路端点偏差过大',1;
IF EXISTS (SELECT 1 FROM dbo.model WHERE geom.STEquals(geom.STEnvelope())=0)
    THROW 51103,N'模型几何不是外接矩形',1;
DECLARE @q geometry=geometry::Point(458026.711,3854908.125,4547);
IF (SELECT COUNT(*) FROM dbo.installation WHERE geom.STDistance(@q)<=24)<>6
   OR (SELECT COUNT(*) FROM dbo.installation WHERE geom.STDistance(@q)=0)<>3
    THROW 51104,N'同址多设备或第二查询中心错误',1;
IF EXISTS (SELECT 1 FROM dbo.installation WHERE geom.STDistance(geometry::Point(0,0,4547))<=24)
    THROW 51105,N'空查询失败',1;
IF (SELECT COUNT(*) FROM (VALUES (24.0),(24.001)) AS x(m)
    WHERE geometry::Point(x.m,0,4547).STDistance(geometry::Point(0,0,4547))<=24)<>1
    THROW 51106,N'闭区间错误',1;
BEGIN TRY
    BEGIN TRANSACTION;
    INSERT dbo.device_indicator SELECT TOP(1) device_id,indicator_id FROM dbo.device_indicator;
    THROW 51107,N'联合主键没有拦截重复记录',1;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK;
    IF ERROR_NUMBER()<>2627 THROW;
END CATCH;
BEGIN TRY
    BEGIN TRANSACTION;
    INSERT dbo.device(device_id,kind,model_id) VALUES ('TEST','test',-1);
    THROW 51108,N'不存在的模型编号未被拦截',1;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK;
    IF ERROR_NUMBER()<>547 THROW;
END CATCH;
IF EXISTS (SELECT 1 FROM dbo.device WHERE device_id='LAB-DEMO') THROW 51109,N'演示点残留',1;
SELECT 'PASS' AS checks,COUNT(*) AS devices FROM dbo.device;
