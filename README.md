# 化工园区空间管理系统

用 SQL Server 2019 LocalDB 和 T-SQL 实现设备邻近查询、路段裁剪、监测覆盖面积统计与空间索引对照实验。网页用邻近查询生成设备点位核对清单，附道路参考；面积覆盖率和执行计划保存在本地 results 目录。

**实验报告**　[在线阅读](docs/实验报告.md) · [PDF 版](docs/空间数据库实验报告.pdf) · [Word 版](docs/空间数据库实验报告.docx) · [图纸与结果目录](docs/README.md)

## 从检修点生成现场核查清单

收到检修设备编号后，先搜索并选中设备，输入核查半径，再打开按平面坐标分组的清单。可在地图点选坐标组，逐台核对设备编号、安装高度和监测指标；导出的 CSV 保留每台设备与坐标组的对应关系，可离线填入“已核对／未找到／信息不符”和备注。

以 **TK-003L** 为例，选择匹配的 TANK_005 后点击“100 米”。示例含 **42 个平面坐标组、81 台设备**，其中 25 组有多台设备。组内设备仍逐台列出；同 X/Y 不代表同楼层、同入口或能在现场一次核完。范围仅用于核对资料，不代表风险边界、可通行路线或实时工况。

- [设备检索](backend/devices.sql)通过编号或模型名查找安装坐标，每页 12 条。
- [范围核查](backend/query.sql)用 STDistance 含边界筛选，再以 EPSG:4547 的精确 X/Y 分组。网页请求 `/api/query?x=…&y=…&radius=…&mode=inspection`，一次返回地图和完整清单。导出复用当前结果，不重新查库；参数有改动或查询失败时不能导出旧结果。原分页接口和最近八台明细仍可用于实验对照。
- [部门统计](personnel/src/main/java/com/at/service/EmployeeDirectory.java)按部门汇总人员状态，点击部门可查看精确匹配的名单。员工表没有实时位置字段，系统不把在岗人数算作核查范围内人数。

## 启动完整的公开版

准备 Windows、SQL Server 2019 LocalDB、JDK 21、Maven 和本机 MySQL 8，按[首次配置](personnel/README.md)准备空库。确认 8081 和 8765 端口可用后，在仓库根目录运行下列命令。

```powershell
powershell.exe -NoProfile -File .\personnel\Start-Staff.ps1 -WithMap
```

启动后打开[管理系统](http://127.0.0.1:8081/staff/index.html#map)。访客可以核查设备，首次进入员工档案时在本机创建管理员。按 Q 退出，人员库保留。公开版包含二维核查和人员业务，已有超图环境的原工程可另外接入三维场景。

## 登录、退出与人员管理

[人员管理启动说明](personnel/README.md) · [前端代码](personnel/src/main/resources/static/staff) · [Java 后端](personnel/src/main/java/com/at) · [三维园区接入文件](personnel/integration/README.md)

管理员可以开通账号，新增、编辑和删除员工，按姓名、工号、部门及在岗状态筛选。普通账号只能查询，电话等字段在服务端隐藏。退出后原会话立即失效。

![人员管理示例，使用测试数据](personnel/preview.png)

报告共 15 页。第 2 至 5 页介绍数据流、局部及整体 E-R 图和关系模式，第 6 至 9 页给出数据库操作与执行计划，第 10 至 13 页说明系统设计、功能实现和测试，第 14 至 15 页为实验体会及 SQL 附录。

## 一键启动空间查询

1. 在 Windows 上准备 Windows PowerShell 5.1 和 **SQL Server 2019 Express LocalDB 15.x**。在终端执行 `SqlLocalDB.exe versions` 应能看到 15.x。
2. 用 Git 克隆仓库，或在 GitHub 选择 **Code → Download ZIP** 并完整解压。若 Windows 将下载的脚本标记为来自网络，请核对源码后按本机策略解除文件阻止。
3. 双击根目录的 **start.cmd**。脚本导入数据、执行 SQL 实验并自动打开 [本机演示页](http://localhost:8765/)。运行时请保留命令窗口，结束时在该窗口按 **Q** 关闭服务并清理临时库。

单独运行空间查询无需 Node.js、Java、Python、MySQL 或 GIS 服务。人员模块另需 JDK 21、Maven 和本机 MySQL。GitHub 托管源码，演示在本机运行。

![原实验的 100 米查询示例](preview.png)

上图保留原实验界面用于对照。默认半径 24 米，命中 17 台设备、8 个平面坐标组；点击“100 米”展现 42 个组和 81 台设备。相交模型外接矩形数放在“查看 SQL”中作为实验指标；道路裁剪长度放在“道路参考”。底图与部分道路中心线有偏差，路段裁剪和长度均按 GeoJSON 导入的几何计算。[黑白 E-R 图](frontend/er.svg)和原始 SQL 实验证据不变。

| 目录或入口 | 作用 |
|---|---|
| [frontend](frontend) | 原生 HTML、CSS 和 JavaScript，绘制点位、道路和查询圆 |
| [backend/server.ps1](backend/server.ps1) | 本机 HTTP 服务，校验坐标与半径并绑定 SQL 参数 |
| [backend/query.sql](backend/query.sql) | 数据库计算距离、排序、相交及裁剪，返回 JSON |
| [sql](sql) | 建库、导入、查询、空间索引对照、测试与导出 |
| [start.cmd](start.cmd) | 启动网页及数据库 |
| [run.ps1](run.ps1) | 默认只跑实验，带 `-Web` 时启动演示 |

若端口占用，可在仓库目录执行以下命令改用 8766 端口。在另一个窗口执行第二条命令检查正常查询、同距排序、空结果和非法半径。

```powershell
powershell.exe -NoProfile -File .\run.ps1 -Web -Port 8766
powershell.exe -NoProfile -File .\tests\web.ps1 -Port 8766
```

开发者也可执行 `node --test tests/inspection.test.mjs`，离线核对分组精度、每台设备是否完整导出和示例数据。Node.js 不是 Windows 演示的运行依赖。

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

运行程序为每次实验创建一个名称随机的用户级 LocalDB 实例和同名临时数据库。它将四个本地文件作为 SQL 参数传入，依序执行脚本并导出结果。正常退出后关闭并移除本轮的临时数据库与实例，不连接原竞赛库。需要保留某次输出时，请先复制结果文件夹。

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
