# 三维园区接入说明

公开仓库可以独立启动[人员模块](../README.md)和[空间数据库实验](../../README.md)。本目录给持有原竞赛工程的开发者提供接入文件。原三维场景、移动端、商业运行环境、账号与数据库运行状态不在公开仓库中。

## Vue 界面

在原工程 frontend 目录先执行 `git apply --check <park.patch 的路径>`，版本匹配后应用 [park.patch](park.patch)。保留本机 /api 代理，按下表放置组件。

| 来源 | 原工程 frontend 内位置 |
|---|---|
| [场景入口](parkPortal.ts) | src/parkPortal.ts |
| [统一页面](portal.html) | staff/index.html |
| [界面脚本与样式](../src/main/resources/static/staff) 中的 staff.js、staff.css、desk.js、desk.css、login.html、login.css、login.js 和 campus.svg | public/staff/ |
| [巡检组件](../../frontend) 下全部文件和 [巡检路网](../../data/patrol.json) | public/staff/spatial/ |

通过 [统一入口](http://127.0.0.1:5173/staff/index.html?park=1#flow) 打开系统。未登录时进入独立登录页，验证成功后再显示导航和业务内容。Vue 直接挂载三维场景，巡检组件使用独立样式作用域，二者共享同一文档。路由仅由主导航改变。切换模块保留当前路线，退出时卸载场景。请勿将含本机配置的三维工程直接部署到公网。

## Java 服务

迁移前备份应用与数据库。保留完整系统原有的主类、配置文件、业务控制器和 Maven 配置。在原 backend/src/main 下按包名合并本模块的会话、认证及员工代码，重点检查下列位置。

- [WebConfig](../src/main/java/com/at/config/WebConfig.java) 注册认证、会话状态与角色检查。仅放行首次初始化和登录。原接口 /api/auth/register 改为管理员开通普通账号。
- [StaffSessions](../src/main/java/com/at/service/StaffSessions.java) 负责初次建号与注销，启动时读取 [staff-session.sql](../src/main/resources/staff-session.sql)。该脚本只新增两张表。原有员工表和用户表保持不变。
- [JwtUtils](../src/main/java/com/at/utils/JwtUtils.java) 为每次登录生成独立标识。旧版会话需要重新登录。
- 合并 InspectionController、Inspections 和 SamplesController，并将 data/devices.geojson、data/flow.json 打包到 classpath 的 catalog/ 目录。应用 [schema.sql](../src/main/resources/schema.sql) 中的 inspection_order 和 inspection_stop 两张工单表，回退时保留两表。
- [EmployeeDirectory](../src/main/java/com/at/service/EmployeeDirectory.java) 在 MySQL 执行条件聚合和分页。原来的 /api/employee/list 仅向管理员返回最多 100 条，新界面统一调用 /api/employee/page。
- 合并完整系统时保留原有的密码升级逻辑与其他业务加载配置。独立版只接受带 Argon2id 标识的摘要。原 MVC 切片测试需要提供 StaffSessions 测试替身。

执行 Maven 测试和打包后，停止本副本原 Java 进程，备份并替换运行包的 app/backend.jar，再用原启动器启动。新旧 Java 服务都使用 8081 端口，不要同时运行。

## 巡检规划与流场分析

需要用 -OpenPark 联合启动时，在本仓库根目录验证并应用 [course.patch](course.patch)。运行 `powershell.exe -NoProfile -File .\run.ps1 -Web -NoBrowser`，由本机 5173 端口的园区前端访问空间接口。登录账号可通过 POST `/api/patrol/history` 录入设备实际检查秒数。巡检页通过 /api/patrol 读取配准路网，通过 /api/patrol/coverage 获取设备覆盖对照和补巡建议，通过 /api/patrol/schedule 获取到站时刻，流场分析通过 /api/flow 按帧读取点位和速度，由 8081 端口的账号服务验证会话。完整演示依赖原工程已发布的超图服务和场景。

## 回滚

先退出新服务，恢复原前端和后端备份。若要继续使用已有账号数据，保留用户表及两张会话表，回退旧鉴权逻辑前应轮换签名密钥，避免已退出的会话再次生效。
