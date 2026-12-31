# 实验6 报告与复核材料

[Word 报告](空间数据库实验报告.docx) · [PDF 报告](空间数据库实验报告.pdf) · [在线阅读](实验报告.md)

- 第三章提供[设备关系图](figures/device.png)、[路网与采样图](figures/roads.png)和[全局模型](figures/global.png)。
- 第五章的[索引对比图](figures/09_flow_index.png)对应[计时记录](evidence/12_flow_2.csv)、[查询统计](evidence/12_flow_3.csv)和[存储占用](evidence/12_flow_4.csv)。[执行计划](evidence/)可用 SQL Server Management Studio 打开。
- 第六章展示[路线](../preview.png)、[覆盖对照](figures/10_patrol_coverage.png)、[跨日计划](figures/11_schedule.png)、[巡检补漏](figures/12_gap.png)、[登录页](figures/13_login.png)、[分层流场](figures/14_field.png)和[水平切片](figures/15_slice.png)。可复核[覆盖查询](../backend/coverage.sql)、[设备补巡查询](../backend/devices.sql)、[补巡测试](../tests/devices.ps1)、[时刻计算](../backend/schedule.sql)和[计划测试](../tests/schedule.ps1)。
- [道路网络最近可达设备及巡检路线](20261216%20-%20道路网络最近设备及巡检路线.md)：实现范围、SQL 查询方案、验证步骤与决策依据。

## 修订版复核说明

本版包含巡检候选路线复用、五类覆盖清单、方案切换、可撤销补巡、跨日计划和流场分析。保留原始数据和历史执行计划，运行界面与设计材料分开维护。封面成员、第一章分工及第八章个人总结附件需要按小组实际情况补齐。

### E-R 图如何读

- [设备与监测项目](figures/device.svg)中，靠近某一实体的数字，表示对侧一个实例可以对应的本端实例数。模型端 0..1 即一台设备最多关联一个模型。安装记录以设备编号作主键兼外键，允许设备在尚未安装时独立存在。本批数据的安装缺失数为零。
- [道路与速度](figures/roads.svg)将起点和终点分别建模。`road_edge` 的两个端点有外键。`patrol_edge` 依赖导入事务核验，后续直接修改数据时不会自动复核节点存在性。若扩展到日常维护，可增加两条外键，同时保留端点坐标和长度检查。
- [全局图](figures/global.svg)列出 11 张业务表。监测配对表将多对多拆成两条一对多联系。路段到安装点的距离由会话临时表保存，改变阈值即可得到不同的设备名单。全网 600 对、最短路线 113 对和该路线 100 台设备是三个不同的统计量。
- [二维局部图](figures/er.svg)只展示设备与原始路网。配准路网与流场见报告图 2、图 3。

### SQL 怎么比较

| 要验证的问题 | 对照材料 | 可以支持的结论 |
|---|---|---|
| 先筛选是否改变前八名 | [A](evidence/A.sqlplan)、[B](evidence/B.sqlplan) 和 [原查询](../sql/06_before.sql) | 在同一 SRID、非空点、确定的同距排序下，前八名一致。送入排序的行数减少，两次逻辑读均为 13。 |
| 索引能否减少读页 | [C](evidence/C.sqlplan)、[D](evidence/D.sqlplan) 和 [索引后查询](../sql/08_after.sql) | 两个计划均为 1,596 次逻辑读。18 条是初筛候选，17 条满足精确半径。没有充分证据判断二维耗时降幅。 |
| 分层索引是否总有收益 | [六组中位数](evidence/12_flow_3.csv)、[测量脚本](../sql/12_flow.sql) | 单层、双层和全域要分开报告。全域的 728 行都要读，耗时中位数增加约 19.9%。 |
| 只求已覆盖名单是否需要全部距离 | [复核脚本](16_review.sql) 第 4 段 | 对有有效距离的设备，最小值不超过阈值等价于至少有一个距离不超过阈值。先过滤再去重可缩小参与分组的数据量。该写法不能直接替换返回未覆盖设备距离的接口。 |

### 在 Windows 上复测

需安装 SQL Server 2019 LocalDB。以下命令在仓库根目录用 PowerShell 执行。它在临时目录复制必要输入，把复核脚本放到编号 15 后执行，避免改动当前项目及覆盖原有 results。原启动器退出时会清理本次创建的独立 LocalDB，CSV 保留在命令输出的临时目录。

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

### 新版验证范围

- 本次在 macOS 上使用本地浏览器运行前端，会话和接口使用模拟响应，巡检、设备与流场使用仓库数据。截图覆盖登录、巡检、差异清单、跨日计划、指定设备补巡、分层流场和 20 米切片。员工档案预览使用虚构数据。
- 运行 `node --test tests/*.test.mjs` 检查路网、流场、候选规划和覆盖清单。[独立几何复核](../tests/coverage.test.mjs)以 31 个方案分别对照添加顺序，按四种半径和五种分类核对 22,272 个非空页。它验证分页前后关联设备信息的结果一致性。实际 SQL Server 排序、耗时及执行计划需在 Windows 上复测。
- 新 SQL 已通过 T-SQL 静态解析。本次未启动 LocalDB 或 MySQL。在 Windows 仓库根目录执行 `powershell.exe -NoProfile -NonInteractive -File .\run.ps1 -CheckCoverage`，可一并运行覆盖、计划单和设备查询的数据库测试。历史计划与计时不代表新版 SQL 的性能。

### 路径计算对照

[测量记录](evidence/planning.csv)的两列为每轮 10 次候选规划的平均毫秒数。基线为 `f15a0ab`，对照为 `613da1f` 的规划逻辑。使用 Node.js 24.20.0 交替运行两版，预热 10 轮后保留 65 轮。中位数分别约为 1.643 和 0.570 毫秒，仅计本机任务计算。系统和设备负载会影响复测数值。

在有完整 Git 历史的仓库根目录运行以下命令。[对照脚本](../tests/benchmark.mjs)先核对 768 组结果，再输出本次计时和查询参数长度。旧版目录可在复测后用 Git worktree remove 移除。

~~~sh
git worktree add --detach ../park-baseline f15a0ab
node tests/benchmark.mjs ../park-baseline > planning-local.csv
git worktree remove ../park-baseline
~~~
