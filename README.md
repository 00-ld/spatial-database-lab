# 化工园区监测设备与道路网络空间数据库实验

用 SQL Server 2019 LocalDB 和 T-SQL 实现设备邻近查询、路段裁剪、监测覆盖面积统计与空间索引对照实验。

## 数据与查询

| 数据文件 | 要素 | 数量 |
|---|---|---:|
| data/devices.geojson | 监测设备点 | 1,072 |
| data/models.geojson | 三维模型平面外接矩形 | 10,286 |
| data/nodes.geojson | 道路节点 | 69 |
| data/edges.geojson | 道路中心线 | 93 |

四份数据均取自园区项目的 GeoJSON 快照，使用 EPSG:4547 投影坐标，单位为米。外接矩形用于模型筛选，不能等同于实际建筑轮廓。

默认样例在 24 米内按距离查找最近 8 台设备，同距时按源文件顺序排序。四组查询应返回相同的有序编号，且脚本应输出 PASS。运行过程会创建临时 LocalDB 实例，结果写入本地 results 目录。

## 本机复现

已在 Windows PowerShell 5.1 和 SQL Server 2019 LocalDB 15.0.4382.1 验证。克隆仓库后，在仓库根目录执行以下命令。无需 MySQL、iServer、外部账号或网络。

```powershell
powershell.exe -NoProfile -NonInteractive -File .\run.ps1
```

运行程序为每次实验创建一个名称随机的用户级 LocalDB 实例，在其中建立 ParkLab 数据库。它将四个本地文件作为 SQL 参数传入，依序执行脚本并导出结果。完成后关闭并移除本轮的临时数据库与实例，不连接原竞赛库。保留的数据可通过脚本重建。需要保留某次输出时，请先复制结果文件夹。

## 脚本和验收

| 文件 | 实验内容 | 结果位置 |
|---|---|---|
| 01_schema.sql | 主键、共享主键、外键、复合主键、检查约束、普通索引 | 表结构见 SQL |
| 02_import.sql | 传入 @models、@devices、@nodes、@edges，解析 JSON，检查 SRID 和记录数 | 数据异常时事务中止 |
| 03_views.sql | v_device、v_road 两个用户视图 | 05、09 使用 |
| 04_dml.sql | 测试点录入、更新、删除、回滚 | 04_dml_1 至 3 |
| 05_attribute.sql | 连接、分类统计、HAVING、NOT EXISTS、EXCEPT | 05_attribute_1 至 7，第 7 个只有表头表示集合差为空 |
| 06_before.sql | A 原程序逻辑的 SQL 实现，B 距离筛选提前 | A、B 执行计划及编号明细 |
| 07_index.sql | 三个空间索引和索引目录 | 07_index_1 |
| 08_after.sql | C 与 B 相同的 SQL，D 指定空间索引 | C、D 执行计划及编号明细 |
| 09_spatial.sql | 矩形与圆、点选、道路裁剪、拓扑检查、覆盖、空间连接 | 09_spatial_1 至 7 |
| 10_tests.sql | 边界、异常、主外键、空集、同址和回滚检查 | 10_tests_1 返回 PASS |
| 11_export.sql | 导出设备属性和点 WKT | 11_export_1 共 1,072 行 |

空间索引使用 SQL Server 的 geometry 自动网格。可在 SSMS 中打开 results 下的四份 .sqlplan 文件，对照扫描方式、实际读取行数和逻辑读。
