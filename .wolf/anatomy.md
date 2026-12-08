# anatomy.md

> Auto-maintained by OpenWolf. Last scanned: 2026-12-08T03:21:41.572Z
> Files: 161 tracked | Anatomy hits: 0 | Misses: 0

## ../../temp/ndm-design-review/

- `drive-alerts-filter.js` — 在已打开的告警中心里，把类型筛选切到「配置漂移」 (~654 tok)
- `drive-alerts.js` — 连接到可见的 Chrome 窗口，注入登录态并打开告警中心 (~544 tok)
- `inspect-alerts-layout.js` — 重载可见浏览器并检查告警表格列宽 / 换行 (~507 tok)
- `verify-a.js` — A 方案验收：数据页宽度统一 xl(1536)；常规数据表行高 43，超长历史表 34 (~939 tok)
- `verify-p1.js` — P1 验收脚本（1920×1200）：告警类型 key、表格溢出、图标按钮可访问名、文字对比度 (~1922 tok)

## ../../temp/ndm-drawio-sample/

- `generate.ts` — Declares outDir (~2449 tok)

## ./

- `CLAUDE.md` — OpenWolf (~1916 tok)
- `NDM用户使用文档.html` — NDM User Guide / 用户使用文档 — Network Device Management (~17168 tok)
- `README_EN.html` — NDM — Network Device Manager (~2571 tok)
- `README_EN.md` — NDM — Network Device Manager (~1985 tok)
- `README.html` — NDM — 网络设备配置管理系统 (~2064 tok)
- `README.md` — Project documentation (~3557 tok)
- `start.bat` (~1159 tok)
- `VERSION` (~3 tok)

## .claude/


## .claude/plans/


## .claude/rules/


## .claude/skills/port-topology-canvas/


## .claude/skills/work-wrap-up/


## .claude/skills/天龙五步/


## .gitnexus/


## .superpowers/sdd/38-30-curried-treehouse/

- `progress.md` — SDD ledger — plan: C:\Users\jingl\.claude\plans\38-30-curried-treehouse.md (~526 tok)

## C:/Users/jingl/.claude/plans/

- `38-30-curried-treehouse.md` — 单设备 AI 修复工作台（实施计划） (~2795 tok)
- `visio-visio-visio-draw-io-visio-draw-io-snuggly-cosmos.md` — 网络拓扑图导出：用 .drawio 替换 Visio (~2473 tok)

## C:/Users/jingl/.claude/plugins/

- `installed_plugins.json.bak-20261029-132159` (~1624 tok)

## C:/Users/jingl/AppData/Local/Temp/ndm-startbat-test/

- `run_test.bat` (~24 tok)

## C:/Users/jingl/AppData/Local/Temp/ndm-startbat-test/bin/

- `npm.bat` (~36 tok)
- `python.bat` (~12 tok)

## agents/


## backend/

- `main.py` — API: 3 endpoints (~1683 tok)
- `requirements.txt` — Python dependencies (~75 tok)

## backend/analyzers/


## backend/analyzers/compliance/

- `checks.py` — 内置判定器 —— 规则通过 `check` 名 + `params` 引用这里面的函数。 (~7360 tok)
- `engine.py` — 配置审计 —— 判定引擎（对外入口）。 (~2705 tok)
- `runner.py` — 全网审计执行器 —— API 端点与「采集后自动跑」共用同一实现。 (~1474 tok)

## backend/api/

- `__init__.py` — API 路由模块 (~101 tok)
- `audit.py` — 配置审计 API 路由。 (~7685 tok)
- `collector.py` — 配置收集 API 路由 (~3485 tok)
- `lifecycle.py` — 设备生命周期 API —— EoL 与保修期的登记、批量导入、刷新与概况。 (~1945 tok)
- `logs.py` — 日志分析 API 路由 (~2678 tok)
- `retention.py` — 数据清理 API —— 用户选保留周数、预览、确认后执行。 (~1649 tok)
- `session.py` — 修复工作台会话 API —— 登录、实时配置、命令执行、心跳与关闭。 (~3421 tok)

## backend/collectors/

- `base.py` — DeviceConnection: connect, send_command, collect_config (~5278 tok)

## backend/models/


## backend/scripts/

- `retention.py` — 数据保留工具 —— 按周清理（与“数据清理”页面同一套规则） (~862 tok)

## backend/services/

- `audit_briefing.py` — AI 专家简报 —— 让 AI 把**确定性审计结论**讲成人话。 (~3869 tok)
- `audit_scheduler.py` — 采集后自动审计（去抖）。 (~634 tok)
- `batch_exec.py` — 批量命令执行 —— 危险命令预检 + 单台执行器。 (~2266 tok)
- `collector_service.py` — 配置收集服务 (~24368 tok)
- `device_session.py` — 设备持久会话 —— 登录一次，保持一条 SSH 连接供修复工作台逐条执行命令。 (~6232 tok)
- `eox_client.py` — Cisco EoX 客户端 —— 按型号批量查生命周期（停止销售 / 停止支持）。 (~1613 tok)
- `lifecycle_status.py` — 生命周期三色判定 —— 唯一实现（spec 第十三节） (~645 tok)
- `remediation_ai.py` — 本地模型修复建议 —— 按设备平台给出命令与简洁说明。 (~5251 tok)

## backend/storage/

- `__init__.py` — 数据存储服务模块 (~175 tok)
- `database.py` — init_db, get_connection, close_connection (~9802 tok)
- `file_manager.py` — 存储管理模块 —— 按周保留（无月归档） (~4096 tok)
- `lifecycle_dal.py` — 设备生命周期数据访问 —— EoL 型号缓存 + 逐序列号保修登记。 (~3970 tok)

## backend/tests/

- `test_audit_api.py` — 审计 API 端点测试 —— 临时库直接调端点函数（HTTP 层之下）。 (~5132 tok)
- `test_audit_briefing.py` — AI 专家简报测试 —— prompt 构建（纯函数）+ 调用链 + 数据装配。 (~4013 tok)
- `test_batch_exec.py` — 批量命令执行测试 —— 黑名单三态 + 单台执行器（mock netmiko）。 (~3287 tok)
- `test_collect_settings.py` — 采集并发配置端点测试。 (~802 tok)
- `test_collect_stream.py` — 采集流式端点测试。 (~474 tok)
- `test_collection_status.py` — 采集落库失败的状态映射测试。 (~438 tok)
- `test_collector_service.py` — collector_service 型号/序列号/成员ID提取测试 — 重点：Aruba CX VSF 堆叠 (~3270 tok)
- `test_compliance_engine.py` — 配置审计引擎测试 —— 解析、判定器、站点作用域、行号契约。 (~7420 tok)
- `test_connection_error_code.py` — 连接失败分类测试。 (~3049 tok)
- `test_database_connection.py` — 数据库连接层 PRAGMA 配置测试。 (~124 tok)
- `test_database_migration.py` — 数据库迁移测试（重点 v10 计数器列 / v11 生成树快照表） (~4863 tok)
- `test_device_session.py` — 设备会话服务测试 —— 持久 SSH 会话、TTL、串行锁与安全边界。 (~2503 tok)
- `test_disk_guard.py` — 采集前磁盘防呆测试。 (~528 tok)
- `test_eox_client.py` — Cisco EoX 客户端测试 —— mock HTTP（凭据到位前无法实盘验证，如实标注）。 (~1598 tok)
- `test_lifecycle_api.py` — 生命周期 API 端点测试 —— 临时库直接调端点函数（HTTP 层之下）。 (~3915 tok)
- `test_lifecycle_checks.py` — 生命周期判定器与「集体性折叠」测试。 (~2846 tok)
- `test_lifecycle_status.py` — 三色状态判定测试（spec 第十三节：绿在保 / 橙临近 / 红出保） (~763 tok)
- `test_logging_setup.py` — 日志框架测试：关键错误必须写进可轮转的文件。 (~222 tok)
- `test_logs_async.py` — 日志分析端点的异步行为测试。 (~763 tok)
- `test_migration_v18.py` — v18/v19 迁移测试：设备身份模型（kind + 物理成员行）+ EoL「未发布」列 (~1364 tok)
- `test_remediation_ai.py` — 本地模型修复建议服务测试 —— 片段、脱敏、本地过滤、JSON 校验与 fallback。 (~2670 tok)
- `test_retention_api.py` — 数据清理 API 测试（临时库 + 临时 data_root，直接调端点函数）。 (~1250 tok)
- `test_retention.py` — 按周保留测试（用户确认口径：日历周、取消月归档）。 (~3076 tok)
- `test_session_api.py` — 修复工作台会话 API 测试（TestClient + 假 DeviceConnection）。 (~3025 tok)
- `test_static_exposure.py` — 静态目录暴露回归测试。 (~344 tok)

## backend/utils/

- `logging_setup.py` — 应用日志：把关键错误写到 ``data_root/logs/ndm.log``（可轮转）。 (~421 tok)
- `platform_map.py` — 设备平台映射 —— 设备表 platform → 审计引擎平台名。 (~322 tok)
- `settings_loader.py` — 配置加载器 (~677 tok)

## config/

- `settings.example.yaml` — NDM 全局配置模板 (~473 tok)
- `settings.yaml` (~278 tok)

## config/audit/

- `company-standard.yaml` — NDM 配置审计 —— 公司总部要求层（CFG-Aruba / CFG-CISCO） (~4390 tok)
- `org-convention.yaml` — NDM 配置审计 —— 组织惯例层（我们自己的使用习惯） (~1407 tok)

## data/


## docker/


## docs/standards/


## docs/superpowers/plans/


## docs/superpowers/specs/

- `2026-12-08-multi-region-deployment-discussion.md` — 多管理员 / 多地区部署架构讨论（讨论记录） (~765 tok)

## frontend/

- `package-lock.json` (~51338 tok)
- `package.json` — Node.js package manifest (~432 tok)

## frontend/src/

- `App.tsx` — 侧栏分组展开态的 localStorage 键 (~4900 tok)
- `main.tsx` — 字体自托管（打包进 dist，无需外网） (~3007 tok)

## frontend/src/components/

- `BriefingDialog.tsx` — 极简 Markdown 渲染：标题行加粗、`- ` 列表、**加粗** —— 不引第三方依赖 (~1114 tok)
- `BriefingTable.tsx` — 简报内嵌表格 —— 数据来自**引擎装配**（audit_briefing.build_tables），不是 AI 生成的。 (~580 tok)
- `ErrorBoundary.tsx` — dictionaries (~728 tok)
- `LifecycleCard.tsx` — 状态 → 芯片配色（与 STATUS_COLOR 同一语义：ok 绿 / soon 橙 / expired 红 / none 灰） (~3835 tok)
- `LifecycleDialogs.tsx` — 生命周期对话框 —— 详情页卡片与生命周期页**共用**（两处写同一 API）。 (~1908 tok)
- `MatrixRain.tsx` — MATRIX_CHARS (~1003 tok)
- `UsDateField.tsx` — ISO 日期（YYYY-MM-DD）或空串 (~392 tok)
- `ViewportNotice.tsx` — 设计基准 1920×1200；低于此宽度给出非阻断提示，不做响应式改造 (~308 tok)

## frontend/src/components/dashboard/

- `ConfigHistoryDialog.tsx` — 每列对应的起始周（与 columns 等长），用于 tooltip / aria-label 的完整区间 (~2279 tok)

## frontend/src/components/devices/

- `BatchCollectionPanel.tsx` — 当前并发槽位数（1–5，页面下拉 3–5）；槽位随该值变化 (~4816 tok)
- `CollectResultDialog.tsx` — CollectResultDialog — renders modal (~1171 tok)
- `DeviceCardGrid.tsx` — DeviceCardGrid (~1878 tok)
- `DeviceTable.tsx` — DeviceTable — renders table (~2759 tok)
- `FrontPanel.tsx` — 端口状态 → 颜色映射 (~5966 tok)
- `ImportDialog.tsx` — ImportDialog — renders table, modal (~2784 tok)

## frontend/src/components/topology/

- `DirectionPad.tsx` — DirectionPad (~467 tok)
- `LocationTopologyCanvas.tsx` — NODE_H (~7832 tok)
- `PortTopologyCanvas.tsx` — 解析设备命名规范：PVGD1SWI02 → { site: "PVG", room: "D1", typeCode: "SWI", num: 2 } (~14520 tok)
- `StpTopologyCanvas.tsx` — 边的运行时数据（buildLayout 注入；finalEdges 里刷新高亮/明细态） (~7123 tok)

## frontend/src/components/workbench/

- `CommandConsole.tsx` — 中间命令控制台：预检 → 执行（配置模式二次确认）→ 输出日志。 (~2519 tok)
- `FindingPanel.tsx` — 高级功能（AI 建议）由父组件注入，避免面板耦合请求逻辑 (~1596 tok)
- `LiveConfigPanel.tsx` — 左侧实时配置：行号、搜索、finding 标红、点击定位。 (~1446 tok)
- `RemediationCard.tsx` — 单条 finding 的 AI 建议：按平台给出命令 + 简洁说明；只填入，不执行。 (~2350 tok)
- `SessionBar.tsx` — 顶部会话栏：设备选择 + 登录表单；登录后显示会话状态与 TTL。 (~1250 tok)

## frontend/src/i18n/

- `en.ts` — Declares en (~13187 tok)
- `zh.ts` — Declares zh (~9798 tok)

## frontend/src/pages/

- `Alerts.tsx` — 字段中文标签映射 (~4676 tok)
- `BatchExec.tsx` — 执行队列的一项 (~7116 tok)
- `batchPolicy.ts` — 批量采集的熔断/重试判定（纯函数，便于单测）。 (~930 tok)
- `ComplianceAudit.tsx` — 与仪表盘一致的图表配色（深色主题） (~8816 tok)
- `ComplianceStandard.tsx` — 档位 → 配色，与查看器审计模式保持一致（刻意不用红色系：这是建议强度不是违规等级） (~7913 tok)
- `Dashboard.tsx` — 区间流量 Top10 —— 周锚定计数器差值算出的区间平均速率，不是瞬时速率 (~11956 tok)
- `DeviceDetail.tsx` — DeviceDetail (~6893 tok)
- `DeviceList.tsx` — 单个设备的完整收集流程（Ping → Collect）。position < 0 / skipPing 表示第二轮重试。 (~8290 tok)
- `Lifecycle.tsx` — 生命周期页 —— 全部物理设备（堆叠成员逐台 + 单机）一行一台。 (~4946 tok)
- `LLMSettings.tsx` — LLM 配置页：日志分析与专家简报共用，Provider 列表顺序即回退顺序 (~1911 tok)
- `LogAnalyzer.tsx` — 严重级别 → 颜色 (数字→hex) (~6929 tok)
- `Login.tsx` — Login (~2311 tok)
- `NetworkTopology.tsx` — NetworkTopology (~1854 tok)
- `PortTopology.tsx` — fadeIn (~2167 tok)
- `Reports.tsx` — 两张表的默认排序：型号字母序 / 吞吐降序 (~4462 tok)
- `Retention.tsx` — GB — renders table, modal (~3494 tok)
- `Viewer.tsx` — 语义颜色常量 — 对应 MUI OLED Dark 主题 (~12706 tok)
- `Workbench.tsx` — 单设备 AI 修复工作台：登录 → 实时配置 → 审计发现 → 命令控制台。 (~3004 tok)
- `workbenchPolicy.ts` — 修复工作台纯函数（便于 vitest 单测）。 (~423 tok)

## frontend/src/services/

- `api.ts` — 规则库概览（含已停用规则——标准页要能重新启用） (~5788 tok)
- `auth.ts` — Exports sessionManager (~596 tok)

## frontend/src/shared/

- `alertTypes.ts` — 后端告警类型 → 前端筛选/展示的唯一清单（新增类型时只改这里 + i18n） (~170 tok)
- `apiError.ts` — axios 错误 → 可读信息（detail 可能是字符串、数组或对象；工作台错误带 error_code）。 (~435 tok)
- `auditFindings.ts` — 审计发现 → 配色与行号索引（Viewer 与修复工作台共用）。 (~473 tok)
- `constants.ts` — 全局共享常量 — 设备颜色、图例、端点前缀 (~1816 tok)
- `dateFormat.ts` — 公司统一美式日期：MM/DD/YYYY（时间 HH:mm:ss） (~409 tok)
- `tableDensity.ts` — 常规数据表：数据行最小高度 43px（1920×1200 @100% 基准） (~105 tok)
- `usDate.ts` — 公司统一美式日期：显示 mm/dd/yyyy，内部/接口使用 ISO（YYYY-MM-DD）。 (~242 tok)

## frontend/src/shared/drawio/

- `core.ts` — draw.io (.drawio) XML 生成核心 (~3832 tok)
- `index.ts` — draw.io 导出统一入口 (~42 tok)
- `locationTopology.ts` — 网络拓扑图 → draw.io (~2904 tok)
- `portTopology.ts` — 端口连接图 → draw.io (~3117 tok)
- `stpTopology.ts` — STP 生成树图 → draw.io (~2809 tok)

## frontend/src/test/

- `alertTypes.test.tsx` — 与 i18n/index.tsx 的 t(key, fallback) 行为一致 (~328 tok)
- `batchCollectionFlow.test.tsx` — devices (~442 tok)
- `batchPolicy.test.tsx` — outcome (~1752 tok)
- `collectorApi.test.tsx` — okResponse (~1134 tok)
- `configHistoryDialog.test.tsx` — Recharts 依赖浏览器尺寸测量；这里只验证可访问性结构 (~462 tok)
- `dateFormat.test.tsx` (~170 tok)
- `deviceTableConcurrency.test.tsx` — device (~445 tok)
- `drawioExport.test.tsx` — 解析生成的 XML，并返回全部 mxCell (~4609 tok)
- `matrixRain.test.tsx` — ctxStub (~698 tok)
- `portTopology.test.tsx` — ReactFlow 在 jsdom 下依赖 ResizeObserver 等浏览器 API，这里只关心画布组件本身能否渲染 (~463 tok)
- `setup.ts` — Mock window.matchMedia (~215 tok)
- `test_login.tsx` — renderLogin (~558 tok)
- `usDate.test.tsx` (~284 tok)
- `usDateField.test.tsx` — onChange (~374 tok)
- `viewportNotice.test.tsx` — setWidth (~402 tok)
- `workbenchFlow.test.tsx` — SESSION (~2434 tok)
- `workbenchPolicy.test.tsx` — command (~929 tok)

## frontend/src/types/

- `index.ts` — 离线物理设备档案（device_members 表） (~4866 tok)

## tests/

