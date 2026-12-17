-- 单起点 Dijkstra。length_m 是道路权重；无方向字段，因此按双向中心线建图。
DECLARE @start geometry = geometry::Point(@x, @y, 4547);
DECLARE @maxAccess float = 200.0;
DECLARE @startNode nvarchar(64), @startAccess float;

SELECT TOP (1) @startNode=node_id, @startAccess=geom.STDistance(@start)
FROM dbo.road_node ORDER BY geom.STDistance(@start), node_id;
IF @startAccess > @maxAccess
BEGIN
    SELECT N'起点距道路超过 200 米，无法可靠接入路网。' AS error
    FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
    RETURN;
END;

-- 小路网只建本次查询的邻接表；起点只运行一遍 Dijkstra。
SELECT from_node, to_node, edge_id, length_m INTO #arc FROM dbo.road_edge
UNION ALL
SELECT to_node, from_node, edge_id, length_m FROM dbo.road_edge;
CREATE INDEX ix_arc_from ON #arc(from_node);

CREATE TABLE #dist(
    node_id nvarchar(64) PRIMARY KEY,
    distance_m float NOT NULL,
    settled bit NOT NULL DEFAULT 0,
    prev_node nvarchar(64) NULL,
    prev_edge nvarchar(100) NULL
);
INSERT #dist(node_id,distance_m) SELECT node_id,1.0E+100 FROM dbo.road_node;
UPDATE #dist SET distance_m=0 WHERE node_id=@startNode;

DECLARE @u nvarchar(64), @du float;
WHILE 1=1
BEGIN
    SELECT TOP (1) @u=node_id,@du=distance_m
    FROM #dist WHERE settled=0 ORDER BY distance_m,node_id;
    IF @u IS NULL OR @du>=1.0E+100 BREAK;
    UPDATE #dist SET settled=1 WHERE node_id=@u;
    UPDATE d SET distance_m=@du+a.length_m,prev_node=@u,prev_edge=a.edge_id
    FROM #dist d JOIN #arc a ON a.to_node=d.node_id
    WHERE a.from_node=@u AND d.settled=0 AND @du+a.length_m<d.distance_m;
    SET @u=NULL;
END;

-- 先按设备到路网节点的接入距离过滤，再比较道路距离+接入距离。
DECLARE @device nvarchar(64), @model nvarchar(200), @kind nvarchar(100),
        @targetNode nvarchar(64), @road float, @access float, @deviceGeom geometry;
SELECT TOP (1)
    @device=v.device_id,@model=v.model_name,@kind=v.kind,
    @targetNode=n.node_id,@road=d.distance_m,@access=n.geom.STDistance(v.geom),@deviceGeom=v.geom
FROM dbo.v_device v
CROSS APPLY (SELECT TOP (1) node_id,geom FROM dbo.road_node
             ORDER BY geom.STDistance(v.geom),node_id) n
JOIN #dist d ON d.node_id=n.node_id AND d.distance_m<1.0E+100
WHERE n.geom.STDistance(v.geom)<=@maxAccess
ORDER BY d.distance_m+n.geom.STDistance(v.geom),v.device_id;

IF @device IS NULL
BEGIN
    SELECT N'没有在道路接入距离 200 米内找到可达设备。' AS error
    FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
    RETURN;
END;

CREATE TABLE #path(seq int IDENTITY(1,1),edge_id nvarchar(100),from_node nvarchar(64),to_node nvarchar(64));
DECLARE @node nvarchar(64)=@targetNode,@prev nvarchar(64),@edge nvarchar(100),@guard int=0;
WHILE @node<>@startNode AND @guard<1000
BEGIN
    SELECT @prev=prev_node,@edge=prev_edge FROM #dist WHERE node_id=@node;
    IF @prev IS NULL BREAK;
    INSERT #path(edge_id,from_node,to_node) VALUES(@edge,@prev,@node);
    SET @node=@prev; SET @guard+=1;
END;

SELECT JSON_QUERY((SELECT @device AS device_id,@model AS model_name,@kind AS kind,
               @startNode AS start_node,@targetNode AS target_node,
               @startAccess AS start_access_m,@access AS device_access_m,
               @road AS road_distance_m,@startAccess+@road+@access AS total_distance_m,
               @maxAccess AS max_access_m,
               @deviceGeom.STX AS x,@deviceGeom.STY AS y
        FOR JSON PATH,WITHOUT_ARRAY_WRAPPER)) AS device,
       JSON_QUERY(ISNULL((SELECT seq,edge_id,from_node,to_node
                          FROM #path ORDER BY seq DESC FOR JSON PATH),N'[]')) AS path
FOR JSON PATH,WITHOUT_ARRAY_WRAPPER;
