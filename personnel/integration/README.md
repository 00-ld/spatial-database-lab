# 三维园区接入说明

公开仓库可以独立启动[人员模块](../README.md)和[空间数据库实验](../../README.md)。本目录给持有原竞赛工程的开发者提供接入文件。原三维场景、移动端、商业运行环境、账号与数据库运行状态不在公开仓库中。

## Vue 界面

从原项目的 frontend 根目录执行 `git apply --check <park.patch 的路径>`，确认版本一致后应用 [park.patch](park.patch)。将 [StaffNavigation.vue](StaffNavigation.vue) 复制到 src/components，将 [staff 目录](../src/main/resources/static/staff) 复制到 public/staff。原工程使用 Vue 3、Pinia、Vue Router 和 Vite。保留原有 /api 同源代理，后端只在本机监听。

页面顶部提供空间数据库实验、人员管理和登录入口。登录后显示账号和退出登录，点击账号可前往业务首页。管理页与园区使用相同浏览器来源，管理员开通的普通账号只能查阅人员列表。请统一使用 127.0.0.1 访问园区，localhost 和 127.0.0.1 的浏览器存储互相独立。

## Java 服务

迁移前备份应用与数据库。保留完整系统原有的主类、配置文件、业务控制器和 Maven 配置。在原 backend/src/main 下按包名合并本模块的会话、认证及员工代码，重点检查下列位置。

- [WebConfig](../src/main/java/com/at/config/WebConfig.java) 注册认证、会话状态与角色检查。仅放行首次初始化和登录。原接口 /api/auth/register 改为管理员开通普通账号。
- [StaffSessions](../src/main/java/com/at/service/StaffSessions.java) 负责初次建号与注销，启动时读取 [staff-session.sql](../src/main/resources/staff-session.sql)。该脚本只新增两张表。原有员工表和用户表保持不变。
- [JwtUtils](../src/main/java/com/at/utils/JwtUtils.java) 为每次登录生成独立标识。旧版会话需要重新登录。
- [EmployeeDirectory](../src/main/java/com/at/service/EmployeeDirectory.java) 在 MySQL 执行条件聚合和分页。原来的 /api/employee/list 仅向管理员返回最多 100 条，新界面统一调用 /api/employee/page。
- 合并完整系统时保留原有的密码升级逻辑与其他业务加载配置。独立版只接受带 Argon2id 标识的摘要。原 MVC 切片测试需要提供 StaffSessions 测试替身。

执行 Maven 测试和打包后，停止本副本原 Java 进程，备份并替换运行包的 app/backend.jar，再用原启动器启动。新旧 Java 服务都使用 8081 端口，不要同时运行。

## 三维点选与课程实验

需要从三维选点进入查询时，在课程仓库根目录验证并应用 [course.patch](course.patch)。运行 `powershell.exe -NoProfile -File .\run.ps1 -Web -NoBrowser`，由本机 5173 端口的园区前端嵌入课程查询页面。选点时传递投影坐标，SQL Server 只查询课程数据快照。完整演示依赖原工程已发布的超图服务和场景。

## 回滚

先退出新服务，恢复原前端和后端备份。若要继续使用已有账号数据，保留用户表及两张会话表，回退旧鉴权逻辑前应轮换签名密钥，避免已退出的会话再次生效。
