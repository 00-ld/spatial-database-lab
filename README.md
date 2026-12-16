# 化工园区空间管理系统

按竞赛底图和配准路网规划巡检路线，从原竞赛 UDBX 提取三维流场，在 SQL Server 2019 LocalDB 中保存带 Z 值的点和每帧速度。保留二维设备、路网及空间索引 SQL 实验。

**实验报告**　[在线阅读](docs/实验报告.md) · [PDF 版](docs/空间数据库实验报告.pdf) · [Word 版](docs/空间数据库实验报告.docx) · [图纸与结果目录](docs/README.md)

## 巡检补漏

从小车巡检点击“查未覆盖设备”，或从左侧“巡检补漏”按编号检索。蓝线表示当前路线，黄虚线为补巡预览。确认前核对增加里程、新增覆盖与原覆盖损失。应用后可撤销最近一次补巡，再次编辑任务会取消撤销入口。

按当前封路、巡检顺序和覆盖半径，系统逐个试算新增一个中途点。SQL Server 按设备比较可覆盖该目标的路线，优先选里程最短的方案。以 01 号车默认任务和 25 米阈值为例，IR-TK-411 距路线从 87.9 米降至 12.6 米，新增覆盖 24 台，原覆盖减少 8 台。该指标不表示检查完成，多次补巡后应重新核对重点设备。

![按目标设备对比补巡路线](docs/figures/12_gap.png)

### 空间查询

登录后点击“小车巡检”下方的“巡检补漏”。输入设备编号、完整中文类型（如气象站）或模型名（如 TANK_005）。选择“全部位置”可查看 1,072 台设备，包括底图外的 10 台。点击地图默认查 50 米内设备，也可指定半径。底图左上角为原点，向东 565 米、向南 167 米处的 25 米范围内有 18 台设备。

[查询语句](backend/devices.sql)通过 /api/devices 接收条件，用 STDistance 计算投影平面距离，每页 8 条，点击记录查看安装高度和投影坐标。

## 巡检计划单

登录后在“小车巡检”中选好路线和车速，打开“巡检计划”，设置出发时间和中途停留分钟数。点击“在图上看”定位到站位置。可单独打印计划单和当前页设备清单。

[计划查询](backend/schedule.sql)通过 /api/patrol/schedule 接收分段道路编号。SQL Server 用 STLength 和窗口求和累计行驶距离，计入重复通行和中途停留，自动处理跨日。终点不计停留。结果为模拟时间，不代表实际到场。

![巡检计划](docs/figures/11_schedule.png)

## 这条路线能覆盖哪些设备？

在“小车巡检”中点地图下方的“查看分析”。可以比较两种巡检顺序，调整 10、25、50、100 米的距离阈值，并在清单里查看未覆盖设备、已覆盖设备或只在另一条路线范围内的设备。点“定位”在底图上标出设备。点“加入补巡”采用建议并重新计算。

以 01 号车、未封路、距道路中心线不超过 25 米为例，SQL Server 对照结果如下。

| 方案 | 行驶距离 | 覆盖设备 | 图内覆盖率 |
|---|---:|---:|---:|
| 按添加顺序 | 2,388 米 | 164 台 | 15.4% |
| 最短路线 | 1,703 米 | 100 台 | 9.4% |
| 在最短路线任务中增加 12 号路口 | 2,317 米 | 168 台 | 15.8% |

前两条路线共同覆盖 85 台。若只看总数，会漏掉第一条路线独有的 79 台和第二条独有的 15 台。补巡后保留最短路线覆盖的 100 台，另增加 68 台。与最初的添加顺序相比，里程减少 71 米，覆盖总数净增 4 台。不同方案的设备名单可能不同。该分析仅衡量平面接近程度，不判断现场检查完成情况、视线遮挡和传感器有效性。

![SQL Server 沿线设备覆盖分析](docs/figures/10_patrol_coverage.png)

### SQL 如何参与决策

1. [距离计算](sql/15_patrol_distance.sql) 将 EPSG:4547 安装点转换到底图局部米坐标，x = 东坐标 − 457447.93，y = 3854994.90 − 北坐标。1,072 台设备中有 1,062 台落入 1000 × 540 米底图，图外 10 台单独计数。启动时 SQL Server 通过 STDistance() 计算 46 × 1,062 = 48,852 组路段与设备的距离，建立本次会话使用的[距离快照](docs/evidence/15_patrol_distance_1.csv)。原始安装记录不变，退出时临时表随连接释放。
2. [候选路线生成](frontend/coverage-plans.js) 保留起终点、原巡检点、封路条件及排序模式，逐一试加可达路口，传递路段编号。01 号车示例有 29 个候选点。达到 6 个中间站后仅比较两种顺序。
3. [覆盖查询](backend/coverage.sql) 按设备编号取经过路段的最小距离，比较不同方案的设备集合。重复经过路段计入行驶里程，同一设备只计一次。优先推荐覆盖总数增加最多的方案，同数时先选里程短的，再按路口编号排序。SQL 同时给出新增、失去和净增数量。设备明细每页 8 条。
4. 登录后通过 /api/patrol/coverage 获取结果。服务只接受已定义的查询参数。可在仓库根目录执行下方命令，用独立 LocalDB 检查覆盖数、分页、重复路段、无效参数和补巡增量，另用点到折线的独立算法复核推荐结果。

~~~powershell
powershell.exe -NoProfile -NonInteractive -File .\run.ps1 -CheckCoverage
node --test tests/coverage.test.mjs
~~~

## 小车巡检与路径规划

登录后打开“小车巡检”，可从四辆模拟车的预设任务开始。在地图上选择起终点和最多 6 个巡检点，或用右侧路口列表编辑。选择相同起终点可规划闭环。切换“按添加顺序”和“最短路线”比较里程。点击“封路”后选择路段，可重新计算绕行路线。模拟支持暂停、拖动进度与变速。导出的 JSON 含巡检顺序、路段编号、局部坐标、总里程和估算时间。

01 号车沿 15 → 03 → 24 → 23 → 17 行驶 2,388 米。优化后沿 15 → 24 → 03 → 23 → 17 行驶 1,703 米，节省 685 米。封闭 R02 后为 1,708 米，同时封闭 R31 时 03 号点不可达。点击“重置任务”恢复当前车辆的默认设置并解除封路。

![巡检路径规划](preview.png)

[配准路网](data/patrol.json)取自竞赛版 model-road-graph.json，底图与源文件记录的 SHA-256 一致。坐标以图像左上角为原点，X 向右、Y 向下，每米对应 2 像素。在本轮 LocalDB 实验库单独建立 patrol_node 和 patrol_edge。一个事务内导入 34 个节点和 46 条线，核对端点与长度后提交。原二维实验路网使用 EPSG:4547，二者不能直接合并。停止服务会删除本轮临时库，已有 MySQL 业务表不受影响。

服务端校验会话后，由 [patrol.sql](backend/patrol.sql) 返回道路折线和 STLength() 长度。[路径算法](frontend/routing.js)把可用路段当作双向边，通过 Dijkstra 计算站间距离，用状态压缩动态规划求固定起终点下的最短巡检顺序。封路只影响当前页面。用时按匀速估算，不含停车、转向和交通等待。车辆、任务和名称为教学演示配置，未连接实车。

## 三维数据与索引实验

三维数据、计时和速度接口保留。实验6 报告第五章说明[数据规模](docs/evidence/12_flow_4.csv)与[索引耗时对比](docs/figures/09_flow_index.png)。第六章介绍路线、补巡和计划单。本机每次启动重新计时，结果写入 results。

## 启动完整的公开版

准备 Windows、SQL Server 2019 LocalDB、JDK 21、Maven 和本机 MySQL 8，按[首次配置](personnel/README.md)准备空库。确认 8081 和 8765 端口可用后，在仓库根目录运行下列命令。

```powershell
powershell.exe -NoProfile -File .\personnel\Start-Staff.ps1 -WithMap
```

启动后打开[管理系统](http://127.0.0.1:8081/staff/index.html#flow)。所有功能均需先登录。首次使用时在独立登录页创建首位管理员，之后登录会回到原先访问的模块。按 Q 退出，人员库保留。公开版包含巡检规划、三维数据实验和人员业务，已有超图环境的原工程可另外接入三维场景。

## 登录、退出与人员管理

[人员管理启动说明](personnel/README.md) · [前端代码](personnel/src/main/resources/static/staff) · [Java 后端](personnel/src/main/java/com/at) · [三维园区接入文件](personnel/integration/README.md)

管理员可以开通账号，新增、编辑和删除员工，按姓名、工号、部门及在岗状态筛选。普通账号只能查询，电话等字段在服务端隐藏。退出后原会话立即失效。

![人员管理示例，使用测试数据](personnel/preview.png)

## 网页入口与离线实验

双击 start.cmd 等同于上方联合启动命令。巡检网页和人员管理使用同一个登录入口。只需离线重跑 SQL 实验时，执行 powershell.exe -NoProfile -File .\run.ps1 即可，不启动网页。

| 目录或入口 | 作用 |
|---|---|
| [frontend](frontend) | 原生 HTML、CSS 和 JavaScript，编辑巡检任务、计算最短路和模拟行驶 |
| [backend/server.ps1](backend/server.ps1) | 本机 HTTP 服务，验证会话，提供巡检路网和逐帧速度 |
| [backend/flow.sql](backend/flow.sql) | 按帧连接点位和速度，返回本轮计时 |
| [sql](sql) | 建库、导入、查询、空间索引对照、测试与导出 |
| [start.cmd](start.cmd) | 启动网页及数据库 |
| [run.ps1](run.ps1) | 默认只跑实验，带 `-Web` 时启动演示 |

联合启动后另开终端，第一条命令检查未登录访问。第二条命令还会安全提示输入测试会话，逐项核对 7,280 条速度、非法参数和旧接口的下线状态。

```powershell
powershell.exe -NoProfile -File .\tests\web.ps1 -AnonymousOnly
powershell.exe -NoProfile -File .\tests\web.ps1
```

开发者可运行 node --test tests/*.test.mjs 复核投影、边界和原有测试。tests/legacy 仅保存已下线模块的回归夹具，不参与启动和打包。

## 数据与查询

| 数据文件 | 要素 | 数量 |
|---|---|---:|
| data/devices.geojson | 监测设备点 | 1,072 |
| data/models.geojson | 三维模型平面外接矩形 | 10,286 |
| data/nodes.geojson | 道路节点 | 69 |
| data/edges.geojson | 道路中心线 | 93 |
| data/patrol.json | 配准巡检路网 | 34 点，46 条道路 |
| data/flow.json | 三维点和逐帧速度 | 728 点，7,280 条速度 |

前四份数据均取自园区项目的 GeoJSON 快照，使用 EPSG:4547 投影坐标，单位为米。外接矩形用于模型筛选，不能等同于实际建筑轮廓。

离线二维 SQL 样例在 24 米内按距离查找最近 8 台设备，同距时按源文件顺序排序。四组查询应返回相同的有序编号，且脚本应输出 PASS。运行过程会创建临时 LocalDB 实例，结果写入本地 results 目录。

## 本机复现

已在 Windows PowerShell 5.1 和 SQL Server 2019 LocalDB 15.0.4382.1 验证。克隆仓库后，在仓库根目录执行以下命令。无需 MySQL、iServer、外部账号或网络。

```powershell
powershell.exe -NoProfile -NonInteractive -File .\run.ps1
```

运行程序为每次实验创建一个名称随机的用户级 LocalDB 实例和同名临时数据库。它将五个本地文件作为 SQL 参数传入，依序执行脚本并导出结果。正常退出后关闭并移除本轮的临时数据库与实例，不连接原竞赛库。需要保留某次输出时，请先复制结果文件夹。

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
| 12_flow.sql | 三维点与速度、三种范围各 21 组计时 | 12_flow_1 至 5、flow-1 至 6 执行计划 |
| 13_flow_tests.sql | 坐标、边界、空集及约束 | 13_flow_tests_1 |
| 14_patrol.sql | 配准路网导入与长度核对 | [14_patrol_1](docs/evidence/14_patrol_1.csv) |

三维来源为原竞赛 flow_velocity_4547.udbx 中的 DiffusionVelocityField。以 SmID 为点号，x_num、y_num、z_num 对应投影坐标和高度，u000/v000/w000 至 u009/v009/w009 依序组成 frames。每个点保留 10 帧，未补造数据。各高度同一平面位置的速度序列相同。三维实验采用 Z、X、Y 非聚簇复合索引。

二维空间索引使用 SQL Server 的 geometry 自动网格。可在 SSMS 中打开 results 下的四份 .sqlplan 文件，对照扫描方式、实际读取行数和逻辑读。
