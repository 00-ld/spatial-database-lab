# 实验报告和复核材料

[在线阅读](实验报告.md) · [PDF 版](空间数据库实验报告.pdf) · [Word 版](空间数据库实验报告.docx) · [启动说明](../README.md)

本目录保存课程设计定稿及一次完整的 SQL Server 2019 LocalDB 实验记录。公开版保留姓名、学号和班级空栏。报告中引用的代码路径从仓库根目录开始计算。

## 图纸与页面

| 位置 | 图像 | 可编辑矢量图 |
|---|---|---|
| 第 2 页 | [顶层数据流图](figures/04_context.png) · [一级数据流图](figures/05_level1.png) | [顶层](figures/04_context.svg) · [一级](figures/05_level1.svg) |
| 第 3 页 | [监测设备 E-R 图](figures/02_devices.png) · [道路网络 E-R 图](figures/03_roads.png) | [设备](figures/02_devices.svg) · [路网](figures/03_roads.svg) |
| 第 4 页 | [整体 E-R 图](figures/01_overview.png) | [整体图](figures/01_overview.svg) |
| 第 7 页 | [矩形初筛与圆形判定](figures/06_range.png) | [范围图](figures/06_range.svg) |
| 第 10 页 | [三维表关系](figures/07_flow_schema.png) | 见 12_flow.sql |
| 第 11 页 | [巡检路径规划](../preview.png) · [设备覆盖](figures/10_patrol_coverage.png) | [路网核对](evidence/14_patrol_1.csv) · [安装点和路段距离](evidence/15_patrol_distance_1.csv) |
| 第 12 页 | [索引耗时图](figures/09_flow_index.png) | [中位数](evidence/12_flow_3.csv) |

![整体 E-R 图](figures/01_overview.png)

## 结果复核

[实验结果目录](evidence)内含 29 份 CSV 和 10 份实际执行计划。重新运行时生成的 results 文件夹与本目录分开。不同机器上的耗时和优化器选择可能不同。

| 检查项 | 实验依据 |
|---|---|
| 设备数量、未关联模型和项目统计 | [属性统计](evidence/05_attribute_1.csv) · [项目统计](evidence/05_attribute_2.csv) · [未关联清单](evidence/05_attribute_3.csv) |
| 索引创建前 | [基线结果](evidence/06_before_1.csv) · [条件提前](evidence/06_before_2.csv) · [计划 A](evidence/A.sqlplan) · [计划 B](evidence/B.sqlplan) |
| 索引创建后 | [索引目录](evidence/07_index_1.csv) · [自动选择](evidence/08_after_1.csv) · [指定索引](evidence/08_after_2.csv) · [计划 C](evidence/C.sqlplan) · [计划 D](evidence/D.sqlplan) |
| 空间分析 | [点位筛选](evidence/09_spatial_1.csv) · [相交矩形](evidence/09_spatial_3.csv) · [路段裁剪](evidence/09_spatial_4.csv) · [端点偏差](evidence/09_spatial_5.csv) · [覆盖面积](evidence/09_spatial_6.csv) |
| 三维计时 | [分层](evidence/12_flow_1.csv) · [原始记录](evidence/12_flow_2.csv) · [页占用](evidence/12_flow_4.csv) · [断言](evidence/13_flow_tests_1.csv) |
| 约束与导出 | [SQL 测试](evidence/10_tests_1.csv) · [设备 WKT](evidence/11_export_1.csv) · [网页接口回归脚本](../tests/web.ps1) |

用 SSMS 打开 .sqlplan 后可查看各算子的实际行数和逻辑读。若浏览器预览不了文件，下载仓库 ZIP 后本地打开即可。
