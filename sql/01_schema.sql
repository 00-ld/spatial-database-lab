-- 在空的 ParkLab 实验库内执行。所有坐标均为 CGCS2000 投影米。
SET XACT_ABORT ON;
BEGIN TRANSACTION;
CREATE TABLE dbo.model (
    model_id int PRIMARY KEY CLUSTERED,
    model_name nvarchar(160) NOT NULL UNIQUE,
    geom geometry NOT NULL,
    CHECK (geom.STSrid=4547 AND geom.STGeometryType()='Polygon' AND geom.STIsValid()=1)
);
CREATE TABLE dbo.device (
    device_id nvarchar(64) PRIMARY KEY CLUSTERED,
    kind nvarchar(64) NOT NULL,
    model_id int NULL REFERENCES dbo.model(model_id)
);
CREATE TABLE dbo.installation (
    device_id nvarchar(64) PRIMARY KEY CLUSTERED
        REFERENCES dbo.device(device_id) ON DELETE CASCADE,
    source_seq int NOT NULL UNIQUE CHECK (source_seq>0),
    height_m decimal(12,4) NOT NULL CHECK (height_m>=0),
    radius_m decimal(12,4) NOT NULL CHECK (radius_m>=0),
    geom geometry NOT NULL,
    CHECK (geom.STSrid=4547 AND geom.STGeometryType()='Point' AND geom.STIsEmpty()=0)
);
CREATE TABLE dbo.indicator (
    indicator_id int IDENTITY PRIMARY KEY,
    label nvarchar(80) NOT NULL UNIQUE
);
CREATE TABLE dbo.device_indicator (
    device_id nvarchar(64) NOT NULL REFERENCES dbo.device(device_id) ON DELETE CASCADE,
    indicator_id int NOT NULL REFERENCES dbo.indicator(indicator_id),
    PRIMARY KEY (device_id,indicator_id)
);
CREATE TABLE dbo.road_node (
    node_id nvarchar(64) PRIMARY KEY,
    geom geometry NOT NULL,
    CHECK (geom.STSrid=4547 AND geom.STGeometryType()='Point' AND geom.STIsEmpty()=0)
);
CREATE TABLE dbo.road_edge (
    edge_id nvarchar(100) PRIMARY KEY,
    from_node nvarchar(64) NOT NULL REFERENCES dbo.road_node(node_id),
    to_node nvarchar(64) NOT NULL REFERENCES dbo.road_node(node_id),
    length_m float NOT NULL CHECK (length_m>0),
    geom geometry NOT NULL,
    CHECK (from_node<>to_node),
    CHECK (geom.STSrid=4547 AND geom.STGeometryType()='LineString' AND geom.STIsValid()=1)
);
CREATE NONCLUSTERED INDEX ix_device_model ON dbo.device(model_id);
CREATE NONCLUSTERED INDEX ix_item_device ON dbo.device_indicator(indicator_id,device_id);
CREATE NONCLUSTERED INDEX ix_edge_from ON dbo.road_edge(from_node);
CREATE NONCLUSTERED INDEX ix_edge_to ON dbo.road_edge(to_node);
COMMIT;
