# anatomy.md

> Auto-maintained by OpenWolf. Last scanned: 2026-10-20T05:53:11.428Z
> Files: 64 tracked | Anatomy hits: 0 | Misses: 0

## ./

- `CLAUDE.md` — OpenWolf (~1889 tok)
- `README_EN.html` — NDM — Network Device Manager (~2571 tok)
- `README.html` — NDM — 网络设备配置管理系统 (~2064 tok)
- `README.md` — Project documentation (~3453 tok)
- `start.bat` (~1023 tok)
- `VERSION` (~3 tok)

## .claude/


## .claude/plans/


## .claude/rules/


## .claude/skills/port-topology-canvas/


## .claude/skills/work-wrap-up/


## .claude/skills/天龙五步/


## .gitnexus/


## agents/


## backend/

- `main.py` — API: 3 endpoints (~1491 tok)
- `requirements.txt` — Python dependencies (~75 tok)

## backend/analyzers/


## backend/analyzers/compliance/

- `checks.py` — 内置判定器 —— 规则通过 `check` 名 + `params` 引用这里面的函数。 (~7402 tok)
- `runner.py` — 全网审计执行器 —— API 端点与「采集后自动跑」共用同一实现。 (~1474 tok)

## backend/api/

- `__init__.py` — API 路由模块 (~125 tok)
- `audit.py` — 配置审计 API 路由。 (~7685 tok)
- `collector.py` — 配置收集 API 路由 (~1875 tok)
- `lifecycle.py` — 设备生命周期 API —— EoL 与保修期的登记、批量导入、刷新与概况。 (~1945 tok)
- `logs.py` — 日志分析 API 路由 (~2678 tok)

## backend/collectors/

- `base.py` — DeviceConnection: connect, send_command, collect_config, collect_logs + 13 more (~3687 tok)

## backend/models/


## backend/scripts/


## backend/services/

- `audit_briefing.py` — AI 专家简报 —— 让 AI 把**确定性审计结论**讲成人话。 (~3866 tok)
- `audit_scheduler.py` — 采集后自动审计（去抖）。 (~634 tok)
- `collector_service.py` — 配置收集服务 (~23763 tok)
- `eox_client.py` — Cisco EoX 客户端 —— 按型号批量查生命周期（停止销售 / 停止支持）。 (~1613 tok)
- `lifecycle_status.py` — 生命周期三色判定 —— 唯一实现（spec 第十三节） (~645 tok)

## backend/storage/

- `database.py` — init_db, get_connection, close_connection (~9806 tok)
- `file_manager.py` — 存储管理模块 (~2862 tok)
- `lifecycle_dal.py` — 设备生命周期数据访问 —— EoL 型号缓存 + 逐序列号保修登记。 (~3970 tok)

## backend/tests/

- `test_audit_api.py` — 审计 API 端点测试 —— 临时库直接调端点函数（HTTP 层之下）。 (~5132 tok)
- `test_audit_briefing.py` — AI 专家简报测试 —— prompt 构建（纯函数）+ 调用链 + 数据装配。 (~4013 tok)
- `test_collection_status.py` — 采集落库失败的状态映射测试。 (~438 tok)
- `test_collector_service.py` — collector_service 型号/序列号/成员ID提取测试 — 重点：Aruba CX VSF 堆叠 (~2619 tok)
- `test_compliance_engine.py` — 配置审计引擎测试 —— 解析、判定器、站点作用域、行号契约。 (~7268 tok)
- `test_connection_error_code.py` — 连接失败分类测试。 (~639 tok)
- `test_database_connection.py` — 数据库连接层 PRAGMA 配置测试。 (~124 tok)
- `test_database_migration.py` — 数据库迁移测试（重点 v10 计数器列 / v11 生成树快照表） (~4863 tok)
- `test_eox_client.py` — Cisco EoX 客户端测试 —— mock HTTP（凭据到位前无法实盘验证，如实标注）。 (~1598 tok)
- `test_lifecycle_api.py` — 生命周期 API 端点测试 —— 临时库直接调端点函数（HTTP 层之下）。 (~3915 tok)
- `test_lifecycle_checks.py` — 生命周期判定器与「集体性折叠」测试。 (~2784 tok)
- `test_lifecycle_status.py` — 三色状态判定测试（spec 第十三节：绿在保 / 橙临近 / 红出保） (~763 tok)
- `test_logging_setup.py` — 日志框架测试：关键错误必须写进可轮转的文件。 (~222 tok)
- `test_logs_async.py` — 日志分析端点的异步行为测试。 (~763 tok)
- `test_migration_v18.py` — v18/v19 迁移测试：设备身份模型（kind + 物理成员行）+ EoL「未发布」列 (~1364 tok)
- `test_static_exposure.py` — 静态目录暴露回归测试。 (~344 tok)

## backend/utils/

- `logging_setup.py` — 应用日志：把关键错误写到 ``data_root/logs/ndm.log``（可轮转）。 (~421 tok)

## config/


## config/audit/

- `company-standard.yaml` — NDM 配置审计 —— 公司总部要求层（CFG-Aruba / CFG-CISCO） (~4390 tok)
- `org-convention.yaml` — NDM 配置审计 —— 组织惯例层（我们自己的使用习惯） (~1393 tok)

## data/


## docker/


## docs/standards/


## docs/superpowers/plans/


## docs/superpowers/specs/


## frontend/

- `package.json` — Node.js package manifest (~421 tok)

## frontend/src/

- `App.tsx` — 侧栏分组展开态的 localStorage 键 (~4636 tok)

## frontend/src/components/

- `BriefingDialog.tsx` — 极简 Markdown 渲染：标题行加粗、`- ` 列表、**加粗** —— 不引第三方依赖 (~1099 tok)
- `BriefingTable.tsx` — 简报内嵌表格 —— 数据来自**引擎装配**（audit_briefing.build_tables），不是 AI 生成的。 (~580 tok)
- `LifecycleCard.tsx` — 状态 → 芯片配色（与 STATUS_COLOR 同一语义：ok 绿 / soon 橙 / expired 红 / none 灰） (~3790 tok)
- `LifecycleDialogs.tsx` — 生命周期对话框 —— 详情页卡片与生命周期页**共用**（两处写同一 API）。 (~1908 tok)

## frontend/src/components/devices/

- `BatchCollectionPanel.tsx` — 由父组件更新设备的实时进度（0-100）+ 步骤信息 (~2149 tok)
- `CollectResultDialog.tsx` — CollectResultDialog — renders modal (~1171 tok)
- `DeviceTable.tsx` — DeviceTable — renders table (~2524 tok)

## frontend/src/components/topology/


## frontend/src/i18n/

- `en.ts` — Declares en (~10539 tok)
- `zh.ts` — Declares zh (~7870 tok)

## frontend/src/pages/

- `batchPolicy.ts` — 批量采集的熔断/重试判定（纯函数，便于单测）。 (~537 tok)
- `ComplianceAudit.tsx` — 与仪表盘一致的图表配色（深色主题） (~8725 tok)
- `DeviceList.tsx` — 单个设备的完整收集流程（Ping → Collect）。position < 0 / skipPing 表示第二轮重试。 (~7037 tok)
- `Lifecycle.tsx` — 生命周期页 —— 全部物理设备（堆叠成员逐台 + 单机）一行一台。 (~4873 tok)
- `Viewer.tsx` — 语义颜色常量 — 对应 MUI OLED Dark 主题 (~12959 tok)

## frontend/src/services/

- `api.ts` — Visio 导出 — 发送拓扑数据，返回 .vsdx 文件 Blob (~3914 tok)
- `auth.ts` — Exports sessionManager (~596 tok)

## frontend/src/shared/

- `constants.ts` — 全局共享常量 — 设备颜色、图例、端点前缀 (~1816 tok)

## frontend/src/test/

- `batchPolicy.test.tsx` — outcome (~714 tok)

## frontend/src/types/

- `index.ts` — 离线物理设备档案（device_members 表） (~3429 tok)

## tests/

