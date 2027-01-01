# 实验6 报告与复核材料

[Word 报告](空间数据库实验报告.docx) · [PDF 报告](空间数据库实验报告.pdf) · [在线阅读](实验报告.md)

- 第三章提供[设备关系图](figures/device.png)、[路网与采样图](figures/roads.png)和[全局模型](figures/global.png)。
- 第五章的[索引对比图](figures/09_flow_index.png)对应[计时记录](evidence/12_flow_2.csv)、[查询统计](evidence/12_flow_3.csv)和[存储占用](evidence/12_flow_4.csv)。[执行计划](evidence/)可用 SQL Server Management Studio 打开。
- 第六章展示[路线](../preview.png)、[覆盖对照](figures/10_patrol_coverage.png)、[跨日计划](figures/11_schedule.png)、[巡检补漏](figures/12_gap.png)、[登录页](figures/13_login.png)、[分层流场](figures/14_field.png)和[水平切片](figures/15_slice.png)。可复核[覆盖查询](../backend/coverage.sql)、[设备补巡查询](../backend/devices.sql)、[补巡测试](../tests/devices.ps1)、[时刻计算](../backend/schedule.sql)和[计划测试](../tests/schedule.ps1)。
- [道路网络最近可达设备及巡检路线](20261216%20-%20道路网络最近设备及巡检路线.md)：实现范围、SQL 查询方案、验证步骤与决策依据。

## 现场计时、历史记录与延误重排

[4 分钟中文视频](media/patrol.mp4) · [字幕](media/patrol.srt) · [现场调度](figures/25_field.png) · [进度填报](figures/26_progress.png) · [调整结果](figures/27_result.png) · [四车任务单](evidence/revised.pdf)

报告第 6.23 至 6.26 节的复核材料如下。

- [历史表及估时函数](../sql/17_inspection_history.sql)按回填时间取同一设备最近 21 条，按检查秒数取中位数，结果四舍五入到秒。[记录写入](../backend/history.sql)使用唯一事件编号去重，提交成功后只重算该设备。[恢复脚本](../backend/history.ps1)在启动时重建会话估时表。手工批量写入后应在同一会话执行 `EXEC dbo.refresh_inspection_cost;`。系统只将通过服务写入的记录保存到本机快照。
- [实库脚本](../tests/history.ps1)验证重复请求、无效时长、同址设备、最近 21 条窗口以及 25 条记录的重新载入。另将 22,302 条合成记录置于事务中，测完回滚。默认启动不导入这些样本。[原始数据](evidence/history.json)包括每轮耗时。
- 对同一批历史记录、同一个 50 米全园查询，现场计算中位数和连接会话估时表各预热 3 次，再交替运行 21 次，逐次比较完整 JSON。两版均返回 1,062 台，每台 111 秒。中位耗时由 150.18 降至 20.00 毫秒，P95 由 152.05 降至 21.16 毫秒。一次性填充耗时 170.57 毫秒。未测多用户并发。
- [实库浏览器测试](../tests/field-browser.mjs)通过实际页面回填[三条样本](evidence/samples.json)，核对[原计划](evidence/field.json)、[延误后计划](evidence/revised.json)与每车的锁定前缀、停车、步行、检查和累计延误。12 台保持完成，另有 44 台待查。01 号车交出 3 台，预计末车提前 609 秒。
- [现场调度算法](../frontend/fleet-adjust.js)只允许在接手车辆尚未驶过的路段交接，支持多次上报。[独立测试](../tests/fleet-field.test.mjs)从原始坐标复核步行时间、不同朝向与进度约束。停车按每台设备估算，平面距离未计绕行，仅作作业计划参考。

## 按时调度与完工时间（无历史、未启用现场巡检的对照）

[4 分钟操作与数据库讲解](media/patrol.mp4) · [字幕](media/patrol.srt) · [三车任务单](evidence/timed-sheets.pdf)

报告第 6.19 至 6.22 节对应[车辆推荐](figures/22_recommend.png)、[各车时间表](figures/23_timetable.png)和[超时提示](figures/24_late.png)。

1. [SQL 初始化](../sql/15_patrol_distance.sql)通过临时表 `#patrol_service` 提供按设备类型估算的检查秒数。[选区统计](evidence/service.csv)中 56 台设备共需 121 分钟。调度员可临时统一调整工时，再按设备覆盖。检查值是计划参数，未写回设备档案。
2. [调度算法](../frontend/fleet-time.js)比较最多 4 辆可用车的 15 个非空组合。先保证覆盖，再在按期方案中优先少用车，依次比较末车完工时间、完工时间差和总里程。对于 08:00 至 09:00 的样例，检查工时说明至少需 3 辆，路线验证了 3 辆可行。不能将这个结论推广为任意选区都能求得全局最优。
3. 在仓库根目录运行 `node tests/time-replay.mjs`。[复算脚本](../tests/time-replay.mjs)以 SQL 结果重算各车路线和检查时间，核对[浏览器导出的调度单](evidence/timed.json)。[同车对照](evidence/time-comparison.json)显示，按工时分配后，三辆车的完工时间差从 4 分 43 秒缩短到 18 秒，末车提前 1 分 42 秒到达。
4. [实库浏览器测试](../tests/live-browser.mjs)另验单台覆盖、截止时间调整、跨日、未分配和打印。[录屏工作流记录](https://github.com/00-ld/spatial-database-lab/actions/runs/53101343174)保留本次演示使用的浏览器联调记录。

## 区域选取与多车调度

报告 6.16–6.18 节展示[全园](figures/19_fleet.png)、[框选 56 台](figures/20_area.png)与[单车任务](figures/21_driver.png)。坐标使用园区底图局部米制坐标，矩形含边界，选区只限定设备。车辆可以驶出选区，不经过封闭道路。

1. [区域 SQL](../backend/area.sql) 一次返回选区内全部设备及半径内的候选路段。全园 50 米[实测响应](evidence/area.json)含 1,062 台、1,934 对候选，847 台可分配、215 台没有候选路段。100 米下 1,062 台均可分配。图外 10 台不计入全园。
2. [SQL 实测](../tests/area.ps1) 预热 3 次后[计时 21 次](evidence/area-timing.csv)，全园 50 米查询在 benchmark 作业中的中位数为 19.195 毫秒，P95 为 19.612 毫秒。此测量采用空历史表。计时至读取完整 JSON，不含初始化、鉴权、浏览器分车和绘制。另用 STDistance 直接复算，对 1,934 对及样例 73 对逐一比对，允许误差 0.0000001 米。
3. Chrome 拖框从（500，100）到（700，220），[下载的调度单](evidence/dispatch.json)保留四车 56 台的设备编号、行驶折线、经过顺序和行驶时间。另验两车、变更半径、跨页选择 9 台、粘贴 57 个编号含一个未知编号和四车打印预览。[四车任务单样例](evidence/dispatch-sheets.pdf)由浏览器导出的同一份分配结果生成。
4. [分车算法](../frontend/fleet-route.js)按可达车辆分组均衡台数，尝试不同顺序与道路方向，按总里程与最长单车里程之和选优。单车若超过 8 组不可合并的路段约束，使用插入法和 2-opt 改善顺序。分车结果不保证全局最优。
5. 在仓库根目录运行 `node tests/fleet-replay.mjs`，以保存的 SQL 结果重算并对照浏览器导出的每段道路和设备顺序。[对照结果](evidence/fleet-comparison.json)中 baseline 为按编号轮流分配，optimized 为按路网分配，单位为米。另有[原始几何独立复算](../tests/fleet-route.test.mjs)。

## 多台设备联合巡检

第 6.13 至 6.15 节对应[勾选及预览](figures/16_required.png)、[必查路线](figures/17_dispatch.png)和[跨日计划单](figures/18_required_schedule.png)。[浏览器记录](evidence/portal.json)保留了实际经过的路段、设备顺序和时刻。保留中间站行驶 1,897 米，解除中间站约束行驶 1,699 米。两者均覆盖指定的三台设备。

- [设备查询](../backend/targets.sql)从 `#patrol_distance` 中按编号及未舍入的点线距离检索。10、25、50、100 米内至少有一条候选路段的图内设备分别有 102、448、847、1,062 台，封路可达性由规划器另行判断。
- [实测脚本](../tests/targets.ps1)在 benchmark 作业中预热 3 次，随后 21 次返回一致的[三台设备候选路段](evidence/targets.json)。[计时](evidence/targets-timing.csv)中位数 2.872 毫秒，UTF-8 响应 459 字节，不含鉴权和前端求解。该查询无旧版基线。
- [路线复核](../tests/required-route.test.mjs)使用独立的最短距离矩阵和穷举法验证三台设备的最短里程，覆盖未封路和逐一封闭 46 条道路的条件。另测同址设备、往返和 8 台设备与 6 个中间站的组合。

## 修订版复核说明

本版包含按时调度、区域调度、多设备联合规划、巡检候选路线复用、五类覆盖清单、方案切换、可撤销补巡、跨日计划和流场分析。保留原始数据和历史执行计划，运行界面与设计材料分开维护。封面成员、第一章分工及第八章个人总结附件需要按小组实际情况补齐。

### E-R 图如何读

- [设备与监测项目](figures/device.svg)中，靠近某一实体的数字，表示对侧一个实例可以对应的本端实例数。模型端 0..1 即一台设备最多关联一个模型。安装记录以设备编号作主键兼外键，允许设备在尚未安装时独立存在。本批数据的安装缺失数为零。
- [道路与速度](figures/roads.svg)将起点和终点分别建模。`road_edge` 的两个端点有外键。`patrol_edge` 依赖导入事务核验，后续直接修改数据时不会自动复核节点存在性。若扩展到日常维护，可增加两条外键，同时保留端点坐标和长度检查。
- [全局图](figures/global.svg)列出 12 张业务表。监测配对表将多对多拆成两条一对多联系。路段到安装点的距离由会话临时表保存，改变阈值即可得到不同的设备名单。全网 600 对、最短路线 113 对和该路线 100 台设备是三个不同的统计量。
- [二维局部图](figures/er.svg)只展示设备与原始路网。配准路网与流场见报告图 2、图 3。

### SQL 怎么比较

| 要验证的问题 | 对照材料 | 可以支持的结论 |
|---|---|---|
| 先筛选是否改变前八名 | [A](evidence/A.sqlplan)、[B](evidence/B.sqlplan) 和 [原查询](../sql/06_before.sql) | 在同一 SRID、非空点、确定的同距排序下，前八名一致。送入排序的行数减少，两次逻辑读均为 13。 |
| 索引能否减少读页 | [C](evidence/C.sqlplan)、[D](evidence/D.sqlplan) 和 [索引后查询](../sql/08_after.sql) | 两个计划均为 1,596 次逻辑读。18 条是初筛候选，17 条满足精确半径。没有充分证据判断二维耗时降幅。 |
| 分层索引是否总有收益 | [六组中位数](evidence/12_flow_3.csv)、[测量脚本](../sql/12_flow.sql) | 单层、双层和全域要分开报告。全域的 728 行都要读，耗时中位数增加约 19.9%。 |
| 只求已覆盖名单是否需要全部距离 | [复核脚本](16_review.sql) 第 4 段 | 对有有效距离的设备，最小值不超过阈值等价于至少有一个距离不超过阈值。先过滤再去重可缩小参与分组的数据量。该写法不能直接替换返回未覆盖设备距离的接口。 |

### 在 Windows 上复测

需安装 SQL Server 2019 LocalDB。以下命令在仓库根目录用 PowerShell 执行。它在临时目录复制必要输入，把复核脚本放在建表和初始化脚本之后执行，避免改动当前项目及覆盖原有 results。原启动器退出时会清理本次创建的独立 LocalDB，CSV 保留在命令输出的临时目录。

~~~powershell
$lab = Join-Path ([IO.Path]::GetTempPath()) ("ParkReview-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $lab | Out-Null
Copy-Item .\run.ps1, .\sql, .\data -Destination $lab -Recurse
Copy-Item .\docs\16_review.sql -Destination (Join-Path $lab 'sql')
powershell.exe -NoProfile -NonInteractive -File (Join-Path $lab 'run.ps1')
if ($LASTEXITCODE -ne 0) { throw '复核未完成，请检查上方 SQL 错误。' }
Get-ChildItem (Join-Path $lab 'results\16_review_*.csv') | ForEach-Object {
    $_.FullName
    Import-Csv $_.FullName | Format-Table -AutoSize
}
~~~

预期依次得到最近 8 台设备、4 段裁剪道路合计约 358.95 米、甲烷监测覆盖率约 6.36%、四种路线的覆盖对照。面积覆盖率使用设备自身监测半径，巡检覆盖率采用统一的路线距离阈值。

| 方案编号 | 里程（米） | 覆盖设备 | 较 0 新增 | 较 0 移出 |
|---|---:|---:|---:|---:|
| -1 添加顺序 | 2,388 | 164 | 79 | 15 |
| 0 最短路线 | 1,703 | 100 | 0 | 0 |
| 12 增设 12 号路口 | 2,317 | 168 | 68 | 0 |
| 22 增设 22 号路口 | 1,704 | 116 | 24 | 8 |

### 真实联调与测量记录

[Windows 自动化运行记录](https://github.com/00-ld/spatial-database-lab/actions/runs/53101670291) · [测试工作流](../.github/workflows/spatial.yml) · [浏览器结果](evidence/portal.json) · [原始耗时](evidence/spatial-timing.csv) · [逻辑读](evidence/spatial-reads.csv)

2027 年 1 月 1 日，在两台独立的 Windows Server 2022 执行器上分别完成以下检查。数据库均为新建的测试实例，使用仓库数据，结束后自动清理。

- **门户与数据库**　[联调脚本](../tests/live-portal.ps1)启动 MySQL 8.4.13 和 Java 21，真实创建账号、登录、录入员工档案并按工号检索。[接口测试](../tests/web.ps1)检查会话、跨域预检、路线、覆盖对照、设备检索、10 整帧和 40 个切片，用原始点位核对 7,280 组三分量速度。注销后两个服务均拒绝旧令牌。
- **操作及截图**　[Chrome 测试](../tests/live-browser.mjs)使用普通账号访问实际服务。图 5 至图 23 对应本次运行，未替换接口响应。01 号车的图内设备中有 100 台已在距离范围内，289 台各自可增加一个路口覆盖，673 台需另行规划。查询 IR-TK-411 后确认并撤销改线，核对受影响的 8 个编号。README 的员工档案预览另用虚构数据。
- **数据库对照**　[测量脚本](../tests/measure.ps1)在同一 SQL Server 2019 LocalDB 15.0.4382.1 连接上执行两版参数化命令。旧版 SQL 取自 [8dd4146](https://github.com/00-ld/spatial-database-lab/commit/8dd4146bbea108541d74c6546bb381c67e42ae74)，巡检快照使用不同临时表。七组查询分别[核对响应](../tests/compare-live.mjs)，并在全部 69 个道路节点比较新旧寻址结果。另有 44 项 Node 测试，包括独立几何算法对 22,272 个分页结果的核对。

每组每版预热 3 次，再交替执行 21 次。时间列为中位数 / P95，单位毫秒，P95 采用从小到大第 20 个样本。计时包括客户端调用、数据库查询、JSON 生成和读取，未计鉴权、浏览器绘制与启动。另用独立观察连接读取查询会话的逻辑读计数，在计时完成后各执行一次取差值。逻辑读包含临时表和索引操作，不能等同于磁盘读取量。

| 场景 | 旧版中位数 / P95 | 新版中位数 / P95 | 逻辑读（次） |
|---|---:|---:|---:|
| 道路寻址 | 91.97 / 97.39 | 10.97 / 11.48 | 5,771 → 1,972 |
| 覆盖对比 | 105.18 / 106.78 | 24.65 / 26.07 | 55,095 → 3,889 |
| 附近设备 | 44.80 / 50.84 | 9.44 / 9.95 | 1,993 → 1,343 |
| 指定补巡 | 131.75 / 135.27 | 37.96 / 39.54 | 54,600 → 3,712 |
| 可补巡清单 | 239.04 / 243.45 | 43.21 / 48.23 | 113,476 → 3,949 |
| 整帧流场 | 13.48 / 14.52 | 6.54 / 6.75 | 19 → 19 |
| 单层流场 | 13.49 / 13.86 | 2.70 / 2.85 | 19 → 19 |

- 采样条件为 01 号车默认任务、25 米半径、未封路、第一页。覆盖对比和设备补巡使用[前端生成的 31 个方案](../tests/plans.mjs)。附近设备按底图局部坐标（565，167）检索，指定补巡只计目标查询，不含后续另查移出设备名单的请求。道路寻址起点为（456319.763，3855078.709）。
- 流场以第 09 帧为例。两版共用新版流场索引。整帧按 728 点对照，单层比较旧版取整帧后选 20 米层与新版只取 182 点，两者数值一致。单层的 UTF-8 JSON 由 126,731 降至 24,338 字节，数据库逻辑读保持 19。不能将整体降幅归因于索引。第五章索引实验使用历史记录，数据量测量在新增按帧索引之前完成。
- 新版会话初始化中，脚本 15 约 222 毫秒，脚本 16 约 70 毫秒。旧版巡检快照在同一实例后加载，用时约 165 毫秒。两者调用方式、缓存状态和执行次序不同，单次启动计时仅作成本参考。设备与路网静态时才能复用快照。以上为单用户测量，不代表高并发服务。

### 如何复测

在 GitHub Actions 的 Spatial database integration 中选择 Run workflow 即可分别执行两组联调。在本地 Windows 上可使用下列命令复测 SQL，需 SQL Server 2019 LocalDB、Node.js 24、Git 和包含基线提交的完整仓库。临时目录保存旧查询，输出写入 results。

~~~powershell
$base = Join-Path $env:TEMP ("park-base-" + [guid]::NewGuid().ToString("N"))
git archive --format=zip -o "$base.zip" 8dd4146 backend sql
Expand-Archive "$base.zip" -DestinationPath $base
powershell.exe -NoProfile -File .\run.ps1 -CheckCoverage -BenchmarkBaseline $base
~~~

### 路径计算对照

[测量记录](evidence/planning.csv)的两列为每轮 10 次候选规划的平均毫秒数。基线为 `f15a0ab`，对照为 `613da1f` 的规划逻辑。使用 Node.js 24.20.0 交替运行两版，预热 10 轮后保留 65 轮。中位数分别约为 1.643 和 0.570 毫秒，仅计本机任务计算。系统和设备负载会影响复测数值。

在有完整 Git 历史的仓库根目录运行以下命令。[对照脚本](../tests/benchmark.mjs)先核对 768 组结果，再输出本次计时和查询参数长度。旧版目录可在复测后用 Git worktree remove 移除。

~~~sh
git worktree add --detach ../park-baseline f15a0ab
node tests/benchmark.mjs ../park-baseline > planning-local.csv
git worktree remove ../park-baseline
~~~
