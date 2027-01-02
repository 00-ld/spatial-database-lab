# 园区人员管理

[返回园区空间管理系统](../README.md) · [界面源码](src/main/resources/static/staff) · [Java 接口](src/main/java/com/at/controller) · [业务表](src/main/resources/schema.sql) · [会话表](src/main/resources/staff-session.sql)

![新版人员管理页面，使用虚构员工数据](preview.png)

## 启动与首次登录

建议使用仓库根目录的[联合启动方式](../README.md)，同时运行人员和空间数据服务。以下命令可单独启动人员模块，路网直接由门户加载，空间服务离线时会标出样例模式，可查询覆盖、巡检计划、三维园区与流场。设备检索、区域调度及巡检实耗仍需联合启动。准备 JDK 21、Maven、Windows PowerShell 和本机 MySQL 8 或更高版本。建议单独建一个空的 park_staff 数据库，使用仅能在这个库建表、查询和增删改记录的本地账号。请勿选用生产库。首次构建需要下载 Maven 依赖。

在仓库根目录执行以下命令。启动器在本机终端询问 MySQL 用户名和密码，不会写入项目文件。

```powershell
powershell.exe -NoProfile -File .\personnel\Start-Staff.ps1
```

默认使用本机 MySQL 3306 端口与 park_staff 库，其他配置可通过 -Database 和 -DatabasePort 指定。启动后打开[人员管理](http://127.0.0.1:8081/staff/index.html)。后续可加 -UseBuiltJar 跳过构建。按 Ctrl+C 结束服务。独立启动器默认每次生成临时签名密钥，重启后需要重新登录。员工记录和账号保存在 MySQL 中。

1. 空库首次打开会显示“创建首位管理员”。本人在本机创建账号并设置密码。初始化与管理员写入在同一事务中完成。没有预设账号或密码。
2. 管理员可以新增、编辑和删除员工，按姓名、工号、部门与状态查询，并在“账号管理”中查看账号并开通普通登录账号。部门统计可按部门查看员工名单。删除员工需要确认。入职资料与系统账号各自维护。
3. 普通用户只能查询人员档案，服务端不返回年龄、性别、电话。页面右上角可退出登录，同一账号的其他有效会话不受影响。
4. 已有完整三维系统时，由原 Java 服务提供接口，无需再启动第二套 Java 服务。参考[三维园区接入说明](integration/README.md)。

## 关系模式与实现

| 表 | 键与约束 | 用途 |
|---|---|---|
| user | id 为主键，username 唯一 | 账号、Argon2id 密码摘要与角色 |
| employee | id 为主键，employee_no 唯一 | 员工、部门、岗位、在岗状态与联系方式 |
| staff_bootstrap | 固定主键 1 | 在并发初始化时只允许一次管理员创建 |
| staff_revoked | session_id 为主键，expires_at 有索引 | 记录已注销会话标识和过期时间，不保存完整令牌 |

两张业务表没有员工与账号的一一对应约束。人员信息来自 MySQL，巡检路段和三维流场由 SQL Server LocalDB 计算。所有业务模块在登录后开放。巡检路网和三维流场接口逐次向账号服务确认会话，未登录时返回 HTTP 401。

[分页查询](src/main/java/com/at/service/EmployeeDirectory.java)使用参数绑定、条件聚合、按主键倒序分页，每页最多 100 条。[会话服务](src/main/java/com/at/service/StaffSessions.java)核对账号角色和注销记录。退出后服务端拒绝旧会话，前端清除浏览器本地登录状态。仅限本机使用，勿直接暴露到互联网。

## 测试与回滚

在本目录执行 `mvn package` 运行单元测试并构建。接口回归会创建两个测试账号，必须另建空白测试库，不能复用日常使用的库。分别在两个终端执行下列命令。

```powershell
powershell.exe -NoProfile -File .\Start-Staff.ps1 -Database park_staff_test -Port 18081 -NoBrowser
powershell.exe -NoProfile -File .\tests\smoke.ps1 -Port 18081
```

[回归脚本](tests/smoke.ps1)覆盖初始化、错误登录、并发会话、权限拦截、员工增删改查、重复工号、年龄边界、分页上限与退出失效。测试结束后保留测试库，第二次测试需使用新空库。

升级前备份 MySQL。独立版启动时仅按需建表。回滚时停用服务并恢复原应用和备份。若只撤销完整系统的人员扩展，可保留新增的两张会话表。恢复旧版前需更新签名配置使旧会话失效。
