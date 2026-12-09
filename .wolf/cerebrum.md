# Cerebrum — NDM 跨会话记忆（2026-09-22 精简版）

> 细节与逐会话原文：`.wolf/archive/`（`cerebrum-full`=803 行全文；`cerebrum-merged`=178 行合并版）。grep 它们。
> 维护：条目追加到对应章节，**禁止重开同名章节**；旧条目改在原地；单条一行。
> 归档三档（2026-09-22 整理）：`.wolf/archive/cerebrum-full-2026-09-22.md`（803 行全文）、`cerebrum-merged-2026-09-22.md`（178 行合并版）、本文件（精简版，目标 ≤10KB）；更早的逐条编辑流水在 `archive/memory-before-2026-09-22.md`（3149 行）。
> 自动记录：OpenWolf 自动 buglog **已关**（`.wolf/config.json` → `openwolf.buglog.auto_log=false`，改 true 恢复）；anatomy/memory 只收项目内文件（跨盘 `path.relative` 会回退绝对路径，判定要 `..` + `isAbsolute`）；memory.md 只留最近 500 行（滚动）。

## Do-Not-Repeat

### 工具与流程
- [2026-10-20] 用户问「有没有必要 / 可不可以」这类问题时，**先回答问题和给方案，等确认后再动手**；不要边解释边改代码。start.bat 重建问题曾未回答就先改，被用户指出。
- buglog 按 `error_message` 匹配改，**不按 id**（钩子条目会撞名）。
- OpenWolf 全局包（npm `openwolf/dist/hooks`）部署时会用**出厂版覆盖项目里定制过的 config.json / post-write.js**（auto_log 开关、跨盘守卫都被抹过，2026-09-22 撞见；copy 保留 mtime=安装日）→ 发现 .wolf 配置"自己变回去"就先 `git checkout -- .wolf/` 还原；想永久修得改全局包（影响所有 OpenWolf 项目，先问用户）。
- bash 不写大段内容（heredoc/f-string 裸花括号/反引号）与**内联一行命令**（`$()`、引号 JSON）→ 0 字节怪文件（bug-151，11 次）；Markdown/JSON/代码用 Write/Edit；读 .wolf 用 Read 工具（别打到 GBK 控制台）；`git add` 前 `git status --short`，兜底 `%TEMP%\wolf_sweep.py`。
- 测试与提交同链：`pytest > /tmp/x.log 2>&1; echo exit=$?`（管道吃退出码）。
- 规则变更同步多处：设备名正则 3 处（前端 `parseDeviceName` / `neighbor_parser.DEVICE_NAME_RE` / `role_verifier`）；版本号 5 处（VERSION/start.bat/package.json/README/使用文档）；类型提取以 `neighbor_parser._extract_type` 为准。
- 删函数/常量前 grep；改画布前确认真实际组件（`PortTopologyCanvas` 真、`TopologyCanvas` 死）；新 i18n 键先 grep；零调用方 export 直接删。
- 新列三件套：v1 CREATE TABLE + `_migrate_vN` + **升 SCHEMA_VERSION**；迁移只在 init_db 跑（脚本前先 `init_db('./data')`）。
- `_save_data`/`_save_to_sqlite` 新参数加**末尾带默认值**；Python 默认值参数不能在无默认值前。
- 测试 `cd backend && python -m pytest tests/ -q`；前端改后必须 `npx tsc --noEmit`（vite build 不查类型）。
- NDM 脚本在**项目根**跑（`data_root: ./data` 相对路径）。
- 停后端：netstat 取 PID + `taskkill //PID X //F`（Git Bash 双斜杠）；别 `kill $!`；别 `//IM node.exe`（杀 MCP）。
- 判"是 bug"前先 grep 注释确认设计意图（双轨保留曾被误判）。
- 不为"看起来该可配置"的东西建配置层（C9500 排除规则硬编码）。
- `zip()` 展开成员字段是陷阱（member_ids 空时 0 条）→ **以序列号为主轴**。
- 迁移回填与采集写入的拆分规则逐项对齐（v18 漏 member_versions，bug-287）。
- async 端点里调阻塞 IO（`requests.post` / `analyze_logs` / 数十秒的本地 LLM）必须 `await asyncio.to_thread(...)`；`api/logs.py` 曾漏用，分析期间 SSE 采集进度与其他请求一起卡死（2026-10-19 修复，回归测试 `test_logs_async.py`）。
- [2026-11-25] 给**独立子组件**（如 `ZoomControls`）补 i18n 文案时，必须在该组件内 `const { t } = useI18n()`；主组件作用域里的 `t` 不可见，曾致 `ReferenceError: t is not defined` 并触发整页 ErrorBoundary。vite build 不查类型，改前端后跑 `npx tsc --noEmit`。
- [2026-11-25] 前端装新依赖必须加 `--legacy-peer-deps`：vitest 3.1.1 的 `@vitest/mocker` 声明 peer `vite ^5/^6`，项目用 vite 7.2.7，直接 `npm install` 会 ERESOLVE（bug-153）。
- [2026-11-25] 前端测试必须在 `frontend/` 目录跑 `npx vitest`；在仓库根跑会解析到另一个 vitest（v5.1.1）且不加载 `frontend/vitest.config.ts`，表现为 `localStorage is not defined` 或环境不对。
- [2026-12-07] 并发 worker 启动循环不要用会缩小的 `queue.length` 作条件（`retryNext` 一启动就 `shift`，2 台只起 1 个 worker）；先算 `retryWorkerCount` 再循环。

### 数据与解析
- 数据形态用程序统计判断，别看被截断的输出（栽过两次）；断言前先跑统计脚本。
- 周是 `YYYY-WW`（`2026-38`）；`{年}-{周}` 两段定序，**先排序再取前 N**；周目录严格 `^\d{4}-\d{2}$`。
- 真机输出 CRLF → 先归一化再解析（否则 `^...$` 全废）。
- 计数器列**不过 `_safe_str`**（None 落 NULL，"读到 0"与"没采到"要可分）。
- `present_regex` = **应该有**（未命中才报）；`absent_regex`/`present_flag` 才是命中即报。
- FastAPI 默认参数别用 `Query(...)`；`/{name}` 路由注册在固定路径**之后**。
- URL **路径参数不能承载含 "/" 的值**：uvicorn 先对整条路径 unquote（%2F→/）再交给 Starlette，`/model/{model}` 对 `CISCO2951/K9` 永远 404（GET/PUT 同病）→ 标识符走查询参数（`?model=`）；**路由层问题直调端点函数的单测抓不到**，补最小 app + TestClient 用例（bug-298）。
- 静默失效用"异常组合探针"抓（status=unknown 却带计数器 / is_uplink 全 0 / 路由器快照 0 条）。
- 同数据多消费方同口径同改：config_diff（告警+审计）、版本不一致（报告+anomaly）、`_envelope`+`runner` 两条路径都要接线。
- OneDrive 占位文件先 `cp` 到本地再给 Python 处理。
- 验证生产用**只读**：`sqlite3 file:...?mode=ro`、`curl GET`。
- **库是 WAL 模式**：验证用"生产库副本"时必须走 SQLite **在线备份 API**（`src.backup(dst)`）取一致性快照 —— 直接拷 `.db` 文件会漏掉 `-wal` 里已提交的数据（2026-09-28 栽过：拷贝里看不到刚写的 12 行，误以为修复无效）。
- 检查含中文的内容（审计原文、名单、狼记）一律**写进临时文件再用 Read 工具看**，绝不打到 GBK 控制台 —— print 中文输出同样触发 0 字节怪文件（bug-151 第 13 次）。

## User Preferences
- 编辑字段放**编辑弹窗**（不放页面工具栏）；可点入口要显式（图标/下划线/tooltip）。
- [2026-09-22] **页面名三处统一**（用户定案"为了完美，都改"）：**侧栏标签 = 使用文档章节名 = README 用词**。定案：数据查看器/Viewer、网络拓扑图/Network Topology、端口连接图/Port Topology、告警中心/Alerts、自定义报告/Custom Reports、设备管理/Device Management、配置审计/Configuration Audit、审计标准/Audit Standards、批量执行/Batch Execution、设备生命周期/Device Lifecycle。页面 H1 与侧栏同源（`viewer.title`、`topology.title`、`topology.stpTitle`、`batch.title` 均已对齐）；改动落在 i18n（zh/en）+ 使用文档 HTML + README 三处，改名前先 grep 全部引用点。
- 侧栏导航**分组折叠**（2026-09-22 用户定案）：顶层留高频 3 项（仪表盘 / 设备管理 / 配置查看器），其余分 4 组（拓扑视图 / 审计与合规 / 监控与报告 / 资产与操作）。**当前路由所在组一律展开**（进站/跳转自动打开，避免深链进来看不到高亮）；其余组开合由点击决定、存 localStorage（键 `ndm_nav_groups`），首次进站展开第一组。否决"合并二级页"方案（要动路由与书签）。
- 报告类页面 = 扁平大表 + 位置过滤 + 列头排序 + CSV 导出；能排序就不加筛选；页面级滚动。
- 字体：业务数据正文体；程序性内容 `"Fira Code", monospace`；**画布保持等宽**（勿"顺手统一"）。
- 图表配色**按数据键**不按显示名。
- 拓扑：名为"端口连接图"；图例左侧纵排；方向键盘在 zoom 上方；设备框 名+型号+IP；连线色 WAN>核心>接入；**布局右对齐**；端点聚合标注数量。
- 位置身份 = 名字+IP（采集）；硬件身份 = 序列号+物理名 `名-编号`（画图/保修/版本）；成员必须成为 devices 行；成员号真实优先、不补零（≥10 才补）；1 成员/单机展示不带后缀。
- 版本不一致**只在同一堆叠内**报警。
- 生命周期：维保 2 月 / EoS·EoL 6 月（**日历月**）；未登记橙、`Unavailable` 红；判定在后端纯函数、前端只映射颜色；保修按**管理体**记账；EoL 是**型号级**（点型号格编辑，全型号同步）；两个编辑入口并存。
- 流量 = **周锚定**（本周最早 − 上周最早，周内锁死）；窗口 1/4/13 周；默认只上行口。
- 意图（备件/报废）人工标注，不系统猜。
- 标准 = 可视化编辑 + YAML 唯一权威；层优先级 总部>厂商>惯例（冲突时低层 `disabled`+`superseded_by` 不删）。
- 审计**建议非强制**（无 pass/fail）；导出 `status`=五档 + `severity`(shall/should/vendor/convention)；例外独立 `_exceptions.yaml`（保留可见+单列、过期自动失效、理由/批准人/到期日必填 180 天）。
- 凭据**绝不入文档/不外发**（redact 打码）；总部标准完整版只放 OneDrive，项目内放简化清单。
- 使用文档章节编号**中英连续**（英文插章 → 中文全 +1）。
- 版本号 = `2+月+日`（`2.9.21` = 2026-09-21），**不是 semver**。
- [2026-10-20] **LLM 配置必须能从侧栏直接进入**，不能只藏在日志分析页（用户差点没找到）；独立页面，日志分析页不再保留设置入口（2026-10-20 更正）。
- [2026-10-20] 侧栏按钮垂直间距收紧 1/3：内边距与外边距按 2/3 缩放（导航项 `py` 1→0.67、`mb` 0.25→0.17；组头 `py` 0.75→0.5）。用户确认「效果不错」，此后侧栏密度按此定稿。
- [2026-10-20] 侧栏 logo 下的产品名「NDM · app.title」：字号与导航按钮一致（0.8rem）、纯白 `#FFFFFF`、`fontWeight 600`，并加白色下划线（`textUnderlineOffset 4px`）。下划线先试 2px，用户看后要求改 **1px**。
- [2026-10-20] 侧栏顶部放 Skyworks logo：原图白底深蓝字，处理成**白字/白图形 + 透明底**，让深蓝侧栏自然透出，避免白色方块。
- [2026-11-24] **移动端不作为 NDM 前端评审/修复重点**（用户判定：页面信息密度大，小屏显示不下）。**设计基准为 1920×1200 @ 100% scale（用户确认，推荐使用该分辨率；小屏不推荐）**；评审与截图以 1920×1200 为主、1440 仅作兼容查看。原 P0（移动导航 / 窄屏布局溢出）降级为不修；移动端最多做非阻断的小屏提示，不做响应式改造。
- [2026-11-24] **公司统一使用美式日期 `mm/dd/yyyy`**。前端所有展示日期统一为 `MM/DD/YYYY`（需要时间时用 `HH:mm:ss`），**不要改成 `YYYY-MM-DD`**；设备清单现有的 `MM/DD/YYYY HH:mm:ss` 是基准，其他页面向它对齐。
- [2026-11-25] **配置变更热力图列头用结束周**（如 `W24`），不再显示区间 `W23-W24`；完整区间（`W23 → W24`）放进 tooltip / `aria-label`（如「设备 在 W24（相对 W23）：+2 行」）。理由：与趋势图 x 轴对齐、覆盖最新一周、视觉更简洁（用户确认）。
- [2026-11-25] **日期筛选用美式输入**：显示与输入统一 `mm/dd/yyyy`（`components/UsDateField.tsx` + `shared/usDate.ts`），内部/接口仍传 ISO；原生 `type="date"` 受浏览器区域设置影响，不能作为公司格式的保证。其他页面（生命周期/例外等）的原生日期输入如有需要后续统一替换。
- [2026-11-25] **小屏提示**：`<1600px` 显示可关闭的非阻断 Alert（`components/ViewportNotice.tsx`），关闭状态存 `sessionStorage`（每会话一次）；不做响应式改造（设计基准 1920×1200）。
- [2026-11-25] **EoL 口径**：未登记 EoL **不算问题**（大部分设备本就没有 EoL 公告）；只有已填写且过期才提示。审计「生命周期待查」只针对**保修期**未登记/核实陈旧；未来日期的 EoL 不进问题清单。
- [2026-12-04] **拓扑图导出改为 `.drawio`（放弃 Visio）**；**导出图的所有连线必须横平竖直，直角转弯处加小圆角**（用户硬性要求）。三张拓扑图（网络拓扑图 / 端口连接图 / STP）都要支持。
- [2026-12-04] **draw.io 默认页面 = A4，按内容长宽比自动选方向：宽≥高用横向（1169×827），高>宽用纵向（827×1169）；整张图等比缩放后居中，不得越出纸张**（用户硬性要求）。

## Decision Log
- 身份模型：`kind`(stack/standalone/member) + 成员行（`stack_name`+`member_no`，name 物化）；否决布尔列与全量重构（spec `docs/superpowers/specs/2026-09-22-device-identity-design.md`）；物理名唯一实现 `utils/device_identity.py`。
- 硬件变更：指纹 (platform, 型号集, SN 集, 成员数, slots) diff；成员级自动+留痕，整机级只记录；**意图不自动化**。
- 三色判定 `services/lifecycle_status.py`；颜色 `shared/constants.ts::STATUS_COLOR`；共用对话框 `components/LifecycleDialogs.tsx`。
- 生命周期 EoL **三态**（2026-09-28 用户定案「未发布与未登记是两个概念」）：**有日期 / 未发布 / 未登记**。已核实厂商未公告 = 明确结论（不报待查），未登记才是缺口。**不采用"保修在保兜底 EoL"**（保修是合同日期、EoL 是型号事实；保修按管理体记账，与型号级冲突）。落地：`eol_models.not_announced`（v19）、Cisco EoX"无公告"自动落此状态、型号编辑弹窗手工勾选（**Cisco 与 Aruba 都有**）、判定走 `eol_status(..., not_announced=)`、待查判定 `has_eol = 有日期 or 未发布`。
- 生命周期双轨：Cisco EoX API（凭据未到位，手工兜底）+ Aruba 手工（无公开 API）；保修手工是主路径（SN2INFO 仅 SNTC/PSS）；数据进 DB（v16 两表，`source=api|manual`，manual 不被覆盖）。
- 审计移植 netstd 引擎；采纳《AUTOMATION-Cisco》输出契约、不采纳其 Ansible 实现；一期不扩标准源。
- 规则文件用 ruamel.yaml（`indent 2/4/2` + `width=4096` + `preserve_quotes`；跨行 why 用 `>-`）。
- 状态型告警去重 + 自动消除；事件型不折叠。
- AI 简报：判定归引擎、叙事归 AI；不喂配置原文；不落库。
- 简报**表格插播**（2026-09-28）：AI 只拿"表格目录"（id + 标题），在正文单独一行插 `[table:id]`；表格数据由
  `audit_briefing.build_tables(series, diff)` **纯函数装配**随响应回前端，未知 id 静默降级。图 vs 表：用户看过
  mockup 后选定**只要表格**（趋势含环比列 / 按档位 / 收敛恶化），理由：精确数字用表格更准，且图的交互价值不值这个复杂度。
- 批量执行：三层保护（静态拦截/逐台预览/二次确认）；串行、前端编排、留痕、凭据不入库。
- 采集后自动跑审计：服务端**去抖 60s**，失败隔离。
- **保留（2026-10-20 改版）**：取消自动删除与月归档；用户选保留周数（默认 16，日历周），在「数据清理」页面查看磁盘占用、预览并确认。每周每类留代表：配置/日志/STP/邻居留最后一次；端口留第一次（流量周锚定）；`collections` 元数据行全留。磁盘低于 max(5GB, 10%) 拒绝采集（`disk_full`）。
- **LLM 配置独立页（2026-10-20 用户定案）**：从日志分析对话框抽成 `/llm-settings`，侧栏「监控与报告」加入口；日志分析页不再保留设置图标。Provider 顺序仍是回退顺序，页面直接展示并编辑。
- **侧栏 logo（2026-10-20 用户定案）**：原 `new logo.jpg`（172×64，白底深蓝字）转成白色透明 PNG；侧栏顶部 150px 宽显示，下面保留 `NDM · app.title` 小字。不直接把白底图贴上。
- **start.bat 启动策略（2026-10-20 用户确认）**：默认复用已入库的 `frontend/dist`，直接启动后端，不再每次 `npm run build`；`dist` 缺失时自动构建；`start.bat build` / `--build` 强制重建。日常启动不依赖 Node，改前端时仍由我们构建并提交 dist。
- startup-config：DB 同 running（2 次）；文件只留最新覆盖写；running/startup 比对**双轨**（`config_drift` 告警 + `ops_config_not_saved` 审计）。
- is_uplink 自动推导（STP 根端口 → 对端 SD-WAN → 描述关键词 → 手工覆盖 + LAG 展开），真机 34/36。
- 端口角色**按信号优先级分层不投票**：`vlan trunk allowed <列举>` 不是上行（电话口），`allowed all` 才是干道；判断不出的不进"拿不准"。
- 流量改造只加 2 列原始读数（`in_octets`/`out_octets`），派生值读时算。
- AAA 服务器计数改造（2026-10-08，bug-301，用户选定方案 B + 双平台范围）：新增 `aaa_server_min` 判定器（去重计数，`checks.py`），`hq_cs_/hq_cx_aaa_servers_two` 从 min_count 切换，YAML 去掉 pattern 参数；验证口径 = 全量套件 + 真实规则库对 36 台现网配置复跑（min=2 零命中）。
- 空采集防线（2026-10-08，bug-302，用户选定）：空/过短 running-config → **断线重连**复采一次（同会话重发救不了失步）→ 仍异常按采集失败（% 标记落库 + failed 返回 + 跳过变更/拓扑告警）；审计 skipped 落库 `audit_runs.skipped_json`（schema v20）+ 历史表徽标 / 明细横幅 / 自动审计日志。历史运行 skipped 为 NULL（无从回溯，接受）。
- **仪表盘配置变更图（2026-11-24 用户定案）**：卡片空间有限，默认只显示 Top 5；每张卡片「显示全部」打开 fullScreen `ConfigHistoryDialog`，弹窗内显示全部 10 条折线 + 完整热力图（含颜色图例）。折线设 `isAnimationActive={false}`，避免后台标签页/截图时动画未完成导致线不显示。
- **行高与宽度标准（2026-11-24）**：数据页统一 `Container maxWidth="xl"`(1536)；常规数据表数据行 43px、超长审计历史表 34px，统一放 `shared/tableDensity.ts`；LLM 配置作为表单页保留 `lg`(1200)。日期统一公司美式 `MM/DD/YYYY`，共享 `shared/dateFormat.ts`。

- [2026-12-02] PEKD1SWI01 批量收集策略（用户确认）：**第一轮完全照旧**（登录 1 次、last_read=5s/read_timeout=40s、空配置重连一次）；**仅第二轮重试轮**启用：登录失败 5 秒间隔最多 5 次、配置慢速 last_read=40s/read_timeout=90s、空配置不再二次登录（直接 empty_config）。登录 timeout 保持 120s——设备是 ~15s 明确拒绝，加长无用。
- [2026-12-04] **拓扑导出用前端生成 `.drawio`**：直接用画布实时 `nodes/edges` 坐标、端口标签、VLAN chip 与配色，做到所见即所得；不内嵌 draw.io 编辑器，不新增后端端点。后端 `api/topology_visio.py` 与 `topologyApi.exportVisio` 已删除。
- [2026-12-07] **彻底删除 claude-mem（用户要求）**：卸载插件后停止 MCP/worker 进程，删除 `~/.claude-mem`（275MB）、`~/.claude/plugins/cache/thedotmack`（785MB）、`~/.claude/plugins/marketplaces/thedotmack`（108MB）、`~/.claude/plugins/data/claude-mem-*`、`~/.claude/projects/C--Users-jingl--claude-mem-observer-sessions*`；移除 `thedotmack` 市场登记，并清理历史备份中的旧引用。同期检查 MCP：context7 / playwright / gitnexus 正常；github MCP 仍 401（`api.githubcopilot.com/mcp` 的 Authorization token 无效，显式 header 禁用 OAuth 回退）。
- [2026-12-07] **38 台采集提速（稳妥版，用户选定）**：前端批量并发由硬编码 3 接入 `collection.max_parallel`（默认 5，钳制 1–5，`GET /api/collect/settings`）；前端已 Ping 后传 `skip_ping=True` 跳过后端重复 Ping；首轮熔断按 `waveSize` 泛化（网络/认证判定至少 3 台样本；后续连续失败扫描从首轮之后开始）、重试轮并发帽 4；Aruba AOS-CX 小命令 `last_read` 5→2s（配置命令保持 5/40/90）；新增命令级/单台耗时日志；`frontend/dist` 已重建入库。真机首轮：38 台约 **10 分钟**（2 台失败进第二轮），比原 3 并发节省约 **20 分钟**；5 是上限（浏览器 HTTP/1.1 同源 6 连接，留 1 条给普通 API），不再上 8。
- [2026-12-07] **页面并发选择（方案 B，用户选定）**：设备清单页并发下拉 3/4/5（默认 5），选择后 `PUT /api/collect/settings` 持久化到 `settings.yaml`；`ruamel.yaml` 往返保留注释 + 原子替换；后端钳制 1–5，UI 只暴露 3–5；前端每批开始前再读一次配置，兼容外部修改。
- [2026-12-07] **批量采集进度/动画（用户选定 D，持续打磨）**：批量采集改为每台设备一条 SSE 流（`POST /api/collect/{device}/stream`，进度+最终结果同连接），解决 6 并发时浏览器 6 连接被长 POST 占满、进度轮询被挤掉的问题；大环 + 槽位小环（1–5，页面 3–5），0% 也有可见轨道、100px 宽显示完整设备名；完成一台时绿环 1.6s 弹跳/滚入大环，彩色礼花（18 粒子 + 双层扩散环）炸开，大环在爆炸结束后才跳到新进度；`prefers-reduced-motion` 关闭动画。
- [2026-12-08] **并发上限 5（用户定案）**：默认 5、页面 3–5、后端 1–5；5 条 SSE 留 1 条浏览器连接给普通 API；不再考虑 8。
- [2026-12-08] **批量队列改滚动 worker（用户定案）**：去掉首轮 `Promise.all` 批次屏障；5 个 worker 各自从共享队列取下一台，完成即取下一台；首轮样本按位置异步收集，满 5 台再判定网络/密码/磁盘，判定期间队列继续滚动；小环 52→65px（+25%），飞行环同尺寸。
- [2026-12-07] **第二轮重试串行 bug**：`retryNext` 一启动就 `shift` 队列，原循环条件 `i < retryConcurrency(maxConcurrent, retryQueue.length)` 会随队列缩短而提前结束，2 台只启动 1 个 worker；改为循环前先算 `retryWorkerCount`。
- [2026-12-08] **多地区部署方向（讨论，未实施）**：采集必须就近（SSH 交互式，跨洲 RTT/丢包放大为超时重试），上传可集中；推荐"中心 Web/API/DB + 地区常驻采集代理"三层，代理主动拉任务、不直连 DB；管理员电脑只作浏览器。动态密码几小时过期 → **只能人工触发**，无凭据保管需求；密码仅内存转发、不落任务表/日志、用后即焚；定时采集改为"到期提醒 + 任务草稿 + 一次输入密码跨区分派"。前置条件：服务端全局并发队列 + 真正后端鉴权 + HTTPS。详见 `docs/superpowers/specs/2026-12-08-multi-region-deployment-discussion.md`。
- [2026-12-08] **AI 修复工作台（实施）**：持久 SSH 会话（内存注册表、一设备一会话、空闲 10 分钟/总寿命 60 分钟、密码不落地）+ 实时 running-config 重跑 `engine.analyze`（行号同源）+ 本地模型只用证据片段（脱敏、≤80 行/8000 字符）+ 规则 `fix` 模板优先、AI 只适配占位符 + 结构化 JSON（每条命令带 explanation/risk/平台）+ 建议命令过 `check_commands` + **AI 绝不执行**；本地模型不可用时回退规则模板（source=rule，明确标注非 AI）。
- [2026-12-08] **修复工作台改进（用户实测反馈）**：保存命令按平台（Cisco `copy running-config startup-config`，Aruba `write memory`）；设备输出含 `% Invalid input`/`Invalid input` 判为失败且跳过保存；预检只做危险命令/占位符/模式检查（不校验 CLI 语法，界面已明示）；发现面板改一页一条 + 顶部标签切换；命令控制台新增「AI 检查命令与输出」（本地模型，问题列表 + 修正命令 + 每条说明，填入不执行）。
- [2026-12-08] **工作台会话卡死修复**：页面关闭不会关闭服务端会话（内存态）；前端收到 404/410 必须清空会话状态并回到登录表单，否则会拿着死会话反复报“会话已过期或已关闭”。设备残留会话提供 `force` 强制接管（旧会话正在执行命令时拒绝）；`_mark_broken` 必须 `disconnect`，否则设备 VTY 会话泄漏、反复失败可能耗尽可用行。会话 logger 改为 `ndm.workbench` 才会写入 `data/logs/ndm.log`。
- [2026-12-08] **ZGN 登录僵尸会话根因**：ZGN/TACACS 登录要 25–30 秒；用户在登录请求返回前刷新/关闭页面时，服务端已建好会话但浏览器收不到结果，留下僵尸会话 → 下次登录 `device_busy` → 强制接管 → 重复。登录端点现在在返回前检查 `request.is_disconnected()`，已断开则立即 `close_session` 回收；前端登录中提示“请勿关闭或刷新”。
- [2026-12-09] **410 缓存坑（真实故障）**：`GET /api/session/config` 返回 410 后会被浏览器缓存；之后新会话请求同一 URL 直接被缓存返回 410，**请求根本没有到达后端**（日志只有登录、没有配置请求），表现为“登录成功但立刻会话过期”。修复：session router 统一 `Cache-Control: no-store`（含异常响应与直接 JSONResponse），前端 config/status 再带 `_t=Date.now()` 强制绕过旧缓存。排查时“浏览器显示 410 但后端无请求日志”就是缓存命中的判据。

## Key Learnings

### draw.io 导出（2026-12-04）
- `.drawio` = `mxfile → diagram → mxGraphModel → root → mxCell`；以文件保存必须用 `mxfile` 包装，不能用裸 `mxGraphModel`。
- 连线统一 `edgeStyle=orthogonalEdgeStyle;rounded=1;arcSize=12;...`；自定义 waypoint 全部轴对齐，否则会出现斜线。固定锚点用 `exitX/exitY/entryX/entryY` + `exitPerimeter=0;entryPerimeter=0`。
- 带自定义属性的单元格用 `<object id label ...><mxCell .../></object>`，`label` 在 object 上（内层 mxCell 无 value）；边标签是 `parent=edgeId` 的子 mxCell。
- 用户要求“小圆角”：`rounded=1` 已够小；`arcSize` 对边可视为像素级微调（本次用 12，约 6px）。
- `vitest.config.ts` 的 `include` 只匹配 `src/test/**/*.tsx`，新测试必须用 `.tsx`（即使没有 JSX）。
- draw.io 26.1 起移除 VSDX 导出；不要再指望用 draw.io 转 Visio。
- draw.io A4 横向页面尺寸 = `pageWidth="1169" pageHeight="827"`（A4 纵向 827×1169）。导出时用 `DrawioBuilder` 的 `contentWidth/contentHeight` 传入内容包围盒：宽≥高自动横向，否则纵向；内部按 `min(内宽/内容宽, 内高/内容高, 1)` 等比缩放并居中；字体、间距、线宽、虚线随 `scale` 同步缩放，字体下限 6px。

### 采集命令（改采集前必读）
| 设备 | 端口清单 | 计数器 |
|---|---|---|
| Cisco 2960X/IOS-XE | `show interface status` | `show int counters` |
| Cisco C9500 | 同上 | 同上 **+ 排除 `Po*`/`Hu*`** |
| Cisco 路由器 | `show interfaces description` | `show interfaces stats`（Total 行 Chars In/Out） |
| Aruba AOS-CX | `show interface physical` | `show interface statistics`（**勿加** non-zero/human-readable） |

- 计数器命令**自带端口名且覆盖完整**（C9500 58=58、Aruba 52=52）→ 流量不 join 端口清单。
- `Po*` 在所有 Cisco 都是逻辑口（双计数）；排除**两侧同时做**；路由器只算父口（过滤 `:`/`.`）。
- Aruba VSF 用 `show vsf detail`（Member ID/Type=SKU/Model/Serial 逐成员），`show vsf` 无序列号；成员解析**绝不去重**。
- Cisco 成员表正则第 1 组 = 成员号；成员级软件版本只在 **classic IOS 堆叠**；C9500 SVL 特例用 onboard logging，判定按型号。
- ROM 版本在 `show version`（BOOTLDR 优先）按成员数复制；成员级运行时间只在 ≥2 成员落库（单成员回退设备级）。
- 端口名归一化 `Gi1/1/2` ↔ `GigabitEthernet1/1/2`（Tw/Twe 顺序）；Aruba `show lldp neighbor-info detail`（PORT-ID = 远端端口）。
- LAG：`show lacp aggregates` / `show etherchannel summary`；归一化 `lag14→lag 14`、`port-channel48→po 48`。
- 日志：Cisco `show logging | tail 300`；Aruba 3 字段；Cisco 时间戳无年份用收集年份补。
- STP：两平台同 `show spanning-tree`；认根比**归一化 MAC**；落库行数 = "STP Active"；同层双根桥存在。
- 驱动：Aruba CX 用 `aruba_aoscx`；`DeviceConnection` 必传 platform；Netmiko 4.6 无 look_for_keys。
- 真机回归锚点：2960X 151/150、C9500 57/48、路由器 7 父口、Aruba 52；`counters ⊆ status`。
- **空采集防线缺失**（bug-302，2026-10-08）：SSH 会话读缓冲失步时 `send_command` 可返回空串**而不抛异常** → 空 running-config 被当成功入库、审计静默跳过整台（35/36）。失步签名：`running-config.raw` 0 字节 / `startup-config.raw` 只剩一条后续命令回显 / `boot_history_raw` 混入 show version 输出与后续命令回显。连带误报 config_changed 与 topology_changed 两条假告警。历史同类 3 次（09-15 ×2 + 10-08 PEKD1SWI01）。防线已实施（2026-10-08，bug-302）：空/过短 running-config 断线复采一次（同会话重试救不了失步），仍空标失败且跳过变更/异常告警；审计 skipped 落库（schema v20 `audit_runs.skipped_json`）+ 历史/明细/自动日志展示。

- **Aruba `send_command_timing` 的 `last_read=5s` 是空闲阈值**（2026-12-02，PEKD1SWI01）：设备回显命令后静默 >5s，Netmiko 就返回命令回显（32 字节 `PEKD1SWI01# show running-config
`），`read_timeout=40` 形同虚设；晚到的输出残留在通道里，会被误判为 bug-302 的“会话失步”，并触发断线重连。慢设备上 running/startup-config 要单独放大 `last_read`（20-30s）与 `read_timeout`，不要全局调大（timing 模式每条命令都会等满）。
- [2026-12-07] 提速后的采集参数与埋点：批量并发走 `collection.max_parallel`（1–5，默认 5）；`GET /api/collect/settings` 只返回该值；`collect_device(skip_ping=True)` 跳过重复 Ping；Aruba 小命令 `last_read=2s`，配置命令仍 5s/40s；日志格式 `[命令] device=... cmd=... mode=... 耗时=...s 输出=N字节`（不记录输出内容）。

### 审计与规则
- 现网缺口（2026-09，36 台）：Cisco `user v3` 0/18、`MGMT_ACL` 0/18、明文团体字 4 台、HTTP 未关 ~11/18；Aruba syslog/ACL/cli-session 各 0/18、dhcpv4-snooping trust 2/18。
- AOS-CX 勘误：`ssh server idle-timeout`、`snmpv3 enable` **不存在**；BPDU Guard 拼写 `bpdu-guard`；管理 ACL 要 `apply ... control-plane`（隐式 deny、路由协议留 permit、先带外验证）。
- AAA 顺序 `group X local`（先集中后本地）。
- "配套使用"是审计最值钱部分（L2 安全栈 / SNMPv3 三件套 / NTP 认证 / 日志三件套 / AAA 配套 / 802.1X / BPDU+PortFast 不上干道 / CX trust + source-lockdown）。
- 等价性回归：`git worktree add` 旧码 + 同脚本（显式设 `_db_path`）→ diff；判据 26 规则 id 过滤 **207 = 207**。
- 规则库 59 条（总部 29/厂商 21/惯例 9）；全网 ~486 命中 / 741ms；fix 已命令化（流程类 `# ` 前缀）。
- `collapse_collective`：collective 规则 ≥3 台折叠成一条；顺序 **收集→折叠→落库**。
- 趋势：每周取该周**最后一次**运行；榜图同基准；本周无运行不画。
- 例外两处易写反：**已撤销不参与匹配**；**生效中优先于已过期**；状态由日期推导。
- CUI 线索：25/36 台登录横幅自称可能含 CUI → 待合规口确认（NIST/CMMC/等保）。
- **min_count 是"行计数"不是"台数"**（bug-301）：正则只覆盖一种写法、现网用另一种 = 全量假阳性。Cisco AAA 规则只认 `tacacs server <名>` 命名块，现网 18/18 台全用 `aaa group server tacacs+ … + server-private` 组式（3 台并存命名块才没被误报）。**定"至少 N 台 XX"规则前先拿现网配置核实服务器定义写法**；报告只列失败项，一条假阳性拖累整批可信度。Aruba CX 双写法并存（`tacacs-server host` 全局行 + 组内 `server` 行，同址重复——按行计数会重复计）。**已新增 `aaa_server_min` 专用判定器解决**（bug-301，2026-10-08）：按服务器身份去重，两条 AAA 规则已切换；min_count 保留给写法单一的 NTP/syslog。

### 前端与编排
- 选择联动（bug-300）：凡按当前选中项加载的面板，必须让加载 effect 依赖它（或整块条件渲染）——查看器审计模式曾缺这条依赖，切设备后**静默显示旧设备的配置**（config/指纹/周次全旧）。修的约定：**面板永不显示别的设备的数据**（信封自带 device 字段做归属守卫，不一致就重跑）。
- 批量收集进度用**步骤级加权** `sum(progress)/total`（React 18 批处理会让 N=2 卡死）；SSE 在 Vite 代理不可靠 → **800ms 轮询**；`setBatchStatus` 要 spread 保留字段；`_set_progress` 传当前 pct。
- [2026-12-07] 批量进度：`BatchCollectionPanel` 新增 `concurrency` prop；每台设备用 `collectStream` 的 SSE 进度更新 `statuses`（不再单独轮询）；总环用步骤加权 `overallPct`，飞行/爆炸期间用 `displayedPct` 憋住、爆炸后跳到最新；槽位按 `activeNames` 填充，空位显示 `待分配`；完成触发绿环弹跳 + 彩色礼花。
- [2026-12-08] 批量采集去掉“首轮 5 台全部完成才继续”的屏障：5 个 worker 滚动取队列，完成即取下一台；首轮样本只用于异步熔断判定，不阻塞队列。
- [2026-12-07] 浏览器 per-origin HTTP/1.1 连接上限 6：6 条长 POST 会挤掉进度 GET；批量进度必须与收集共用连接（SSE 流）；本机默认 5，留一条给普通 API。
- `for` 循环别用 `queue.length`（预计算）；`Promise.all` 必须有 `finally`。
- Blob 下载延迟 1s revoke（先 appendChild）；CSV 三件套 = BOM + CRLF/RFC4180 + Blob 时机。
- SPA 缓存：index.html no-cache + bundle 名比对提示；`/assets/` 404 **不回落** index.html。
- 前端测试并非 0 个：`src/test/test_login.tsx` 命中 vitest include，但缺 `@testing-library/dom`（peer）会在 import 阶段整套失败；用 `find -name "*.test.*"` 会漏掉 `test_*.tsx` 命名（2026-10-20 核实）。
- [2026-11-25] 组件渲染回归测试可绕开缺失的 `@testing-library/dom`：用 `renderToStaticMarkup`（react-dom/server）+ `vi.mock('@xyflow/react')`，同步捕获渲染期异常；`src/test/portTopology.test.tsx` 已覆盖端口连接图有邻居数据时的完整渲染路径（空邻居会提前返回，测不到画布控件）。
- [2026-11-25] RTL 组件测试要点（`@testing-library/dom` 已装）：① `setup.ts` 补了 `ResizeObserver` stub（jsdom 无实现）；② MUI required 标签文本含 `*`，`getByLabelText('用户名')` 会失败，用 `/^用户名/`；③ 组件内 `fetch` 需在测试里 `mockResolvedValue`（`setup.ts` 只给空 `vi.fn()`）；④ 受控组件测试须包 `I18nProvider`，否则 `t()` 返回 key。参考 `test_login.tsx` / `matrixRain.test.tsx` / `configHistoryDialog.test.tsx`。
- 白底深色 logo 转深色主题用图：Pillow 按 `alpha = ((250 - min(r,g,b)) / 250) ** 0.5 * 255` 生成白色透明 PNG，保留抗锯齿；不要用整图灰度或简单阈值，否则细线会消失/文字出白边。产物放 `frontend/src/assets/`，Vite 直接 import（2026-10-20）。

### 环境
- 模型**不支持图像输入**（看页面用 `--dump-dom` 或截图给用户）。
- UI 实测可注入假会话 `sessionStorage['ndm_session']`（凭据填假值、**绝不点执行**）。
- MUI multiline 两个 textarea（Playwright 用 `textarea:not([readonly])`）。
- **浏览器实测是必过关**（单测挡不住接线/真实数据形态问题）。
- OpenWolf 钩子：auto buglog 已关（`config.json` → `openwolf.buglog.auto_log`）；anatomy/memory 不收项目外文件。
- **本地 LLM（2026-10-19 用户确认）**：Strata @ `http://127.0.0.1:8080/v1`，模型 `qwen3.8-flash-next-iq3_s`；用户网络是「互联网 + VPN 内网」，开 VPN 时 DeepSeek 不可达 → provider 顺序必须 **Strata 第一、DeepSeek 第二**。`_load_providers`（log_analyzer.py:184）会跳过空 api_key，本地 provider 要填占位 key（`local`）；真实日志 prompt 实测约 30s，`llm.timeout` 已设 120。Strata 支持 `chat_template_kwargs.enable_thinking=false` / `reasoning_effort=none`；修复工作台已支持 provider 级 `extra_body` 透传（2026-12-08），本地 provider 配 `enable_thinking: false` 后约 860 token 返回完整 JSON。**本地推理模型空正文坑**：未关思考时 reasoning 会吃光 max_tokens（900 时 finish_reason=length、content 为空）；默认 max_tokens 已提到 4000，并保留「length 时翻倍重试一次（上限 8000）」保险。
- **本机部署（2026-10-20 用户确认）**：NDM 浏览器始终在本机 → `BIND_HOST=127.0.0.1`；`backend/api/auth.py` 是死代码（前端登录页只调 `sessionManager.setCredentials`，不调 `/api/auth/login`），已删除；`/data` 静态挂载已删（文件统一走 `/api/data/...`）。
- **SQLite 连接唯一入口 `_create_connection`**（WAL + `busy_timeout=30000` + foreign_keys）；采集写库失败 → `_save_data` 返回 error → `collect_device` 返回 `status=partial` + `db_error`，前端批量芯片/结果对话框显示「部分成功」。
- **start.bat 验证方式**：复制到临时目录、只改端口、PATH 前置假的 `python.bat`/`npm.bat`，可验证分支而不停用户正在运行的服务；副本用二进制读写保持 CRLF（2026-10-20）。
- [2026-12-08] Cisco IOS/IOS-XE 标准保存命令是 `copy running-config startup-config`（`write memory` 是旧别名）；AOS-CX 沿用 `write memory`。**预检无法做 CLI 语法校验**——设备没有 dry-run，语法错误只能执行后从输出识别（`% Invalid input` / `Invalid input:`）；工作台已按此标记失败并跳过保存。
- **采集连接超时**：`collect_device` 硬编码 120s（`collector_service.py:780/857`），经 `DeviceConnection` 传给 Netmiko 的 `conn_timeout` / `auth_timeout` / `banner_timeout`；`settings.yaml` 的 `ssh_timeout`（20/20/20）**未被采集链路读取**。Ping 预检 2s + 子进程 5s + TCP22 回退 3s。
- [2026-12-07] settings.yaml 写回：`get_writable_settings_path()`（`SETTINGS_CONFIG_PATH` > `config/settings.yaml`，不回退 example）+ ruamel 往返（保留注释）+ 临时文件 `os.replace`；`PUT /api/collect/settings` 只改 `collection.max_parallel`（1–5），页面下拉 3–5。
- **ui-ux-pro-max 技能（2026-11-24 评估）**：本机已装 v2.5.0（`~/.claude/plugins/cache/...`）。适合做设计规则/配色/字体/图表选型/UX 审查（`--domain chart|ux|color|typography`）；`--stack` 有 react/nextjs/shadcn/tailwind，但**没有 MUI**，代码示例不能照抄（本项目 MUI v5，无 Tailwind/shadcn）。SKILL.md 里 "Stack: React Native" 只是上游模板示例，不是限制。
- **OpenWolf daemon 依赖 pm2（2026-11-25）**：`openwolf init` 会用 pm2 托管后台守护进程（`wolf-daemon.js`：Express/WebSocket 端口 18790 + dashboard 18791 + file-watcher + cron）。本机未装 pm2 时只打印提示，**初始化和核心功能不受影响**（`.wolf` 协议、hooks、anatomy、designqc 均正常）；需要常驻 dashboard 或后台自动扫描再 `pnpm add -g pm2`（本机 pnpm 11.23.0 / npm 11.12.1 可用）。
- **设计评审问题与修复状态（2026-11-24）**：①⑥ 移动端无导航 / 窄屏溢出——**不修**（设计基准 1920×1200，小屏不推荐）；② caption/信息性 `text.disabled` 对比度不足——**已修**（改 `#94A3B8` / `text.secondary`，InputLabel 同步；`palette.text.disabled` 本身保留给真正 disabled 控件）；③ 告警类型显示 `alerts.type_config_drift`——**已修**（`shared/alertTypes.ts` + 中英文文案 + 未知类型回退）；④ IconButton 无可访问名——**已修**（42 个全部补 `aria-label`）；⑤ `MatrixRain` 常驻 rAF、opacity 0.7 且无 reduced-motion——**未修**（可选）；⑦ 告警页 `maxWidth="lg"`(1200) 在 1920 下裁切——**已修**（改 `xl`）；⑧ 页面内容宽度不统一（Dashboard 全宽 / 部分 xl / 告警·报告 lg）——**已修**（2026-11-24 A 批 `5f2c086`：数据页统一 `xl`，表单页保留 `lg`）。P1 验证：构建通过；1920 验收脚本 10 路由全 PASS；前端单测 14 通过（2026-11-25 增至 18 通过 + `portTopology` 回归），`test_login.tsx` 仍因缺 `@testing-library/dom` 失败（既有问题）。截图在 `.wolf/designqc-captures/1920x1200/`。

## 当前状态（2026-10-20）
- **start.bat 启动优化（2026-10-20）**：默认复用 `frontend/dist` 直接启动，`dist` 缺失才构建；`start.bat build` / `--build` 强制重建；隔离测试覆盖默认跳过、build、--build、dist 缺失 4 种分支。
- **LLM 配置独立页 + 侧栏 logo（2026-10-20，commit `6cc9781` / `1346eb2`）**：新增 `/llm-settings`（侧栏「监控与报告」），日志分析页不再保留设置入口；侧栏顶部换白色透明 Skyworks logo + `NDM · app.title` 小字；侧栏按钮间距收紧 1/3；i18n 同步；构建通过、浏览器冒烟无 console 错误。
- **安全修复（2026-10-20，未发版）**：删 `/data` 静态挂载、API 基址改相对路径、绑 `127.0.0.1`、删死 auth 模块；`busy_timeout=30s` + 写库失败 `partial`；批量采集熔断/重试；后端 653 测试全绿；前端构建通过（tsc 仍有既有错误、vitest 缺 `@testing-library/dom`）。
- **数据清理（2026-10-20，未发版）**：按周保留 + 用户确认（默认 16 周可调）；采集不再自动删除；磁盘防呆 `disk_full`；后端 `/api/retention/{status,preview,apply,settings}`，前端「数据清理」页（资产与操作组）；653 后端测试 + 11 策略测试全绿。
- **2.10.19（2026-10-19）**：本地 LLM（Strata）接入 + 日志分析 `asyncio.to_thread` 修复（不再阻塞事件循环）；638 测试全绿。
- **发布 2.9.28**（2026-09-28）：版本号 6 处同步（VERSION / start.bat / package.json / README 徽章 /
  使用文档页头+页脚）。本版内容：EoL「未发布」状态（schema v19）、简报表格插播、两个修复
  （型号含斜杠打不开 EoL 编辑 bug-298、查看器审计模式切设备不刷新 bug-300）。
- 版本 **2.13.0**（AI 修复工作台）；schema **v20**；测试 **752 后端 / 95 前端全绿**；dist 已入库（版号不在前端包里，改版号无需重建）。
- **EoL 三态**（2026-09-28）：Aruba 12 个型号已批量标记「未发布」，全网「生命周期待查」25 → **7 台**
  （余 5 台 Cisco 待标记 + PVGD1SWI03/04 缺保修）。审计简报话术已同步（未登记才计入缺口）。
- 生产库 61 行（12 stack / 24 standalone / 25 member）→ 物理 **49 台**。
- 使用文档：**中英章节编号已全量修正**（此前中文子标题号整体错位，如 17 章下挂 15.1）；已补
  「批量执行」「设备生命周期」两章中英各一（编号 15/16 与 33/34，其余整段顺延）；数据存储章节
  的"最多 10 个周版本"过期内容已改为分层保留。
- **待办（2026-11-25 整理）**：
  - UI P2（2026-11-25 已完成）：安装 `@testing-library/dom`（`--legacy-peer-deps`）并重写 `test_login.tsx`（3 项通过）；`MatrixRain` opacity 0.3 + `prefers-reduced-motion` 静态帧 + 页面隐藏暂停 + `aria-hidden`；紧凑/全屏趋势图补 `role="img"` + `aria-label`（i18n 键 `dashboard.trendA11y`）。全量 7 文件 25 测试通过。
  - UI P3（2026-11-25 已完成）：告警「全部清除」改 `error` 危险色 + 分隔线；日期筛选改用 `UsDateField`（`mm/dd/yyyy` 显示、内部 ISO，非法日期拦截）；`<1600px` 可关闭非阻断提示（`ViewportNotice`，关闭状态存 sessionStorage）。全量 10 文件 37 测试通过。
  - UI 收尾（2026-11-25 已定案并完成）：Dashboard 状态列**保持手动**，`-` 改「未检测」+ tooltip；设备页无数据时**不渲染表格**（空状态卡片已覆盖）。
  - 外部资源（2026-11-25 用户定案）：暂时无法使用外部资源，EoX/SNTC 只保留现有功能、**以手工登记为主**；CUI/CMMC/等保 待合规口有结论前不扩规则。
  - EoL 口径（2026-11-25 用户定案）：**不填 EoL 不算问题**；只有已填写且**过期**才提示。`lifecycle_unknown` 只看保修期（未登记/陈旧）；`eol_announced` 只报已过期日期。已同步规则库、简报话术、i18n 与测试。
  - 生命周期数据：4 台 JL725B（KR3D1SWI01-1/-2、KR5D1SWI01-1/-2）EoL 未登记——按新口径**不算问题**，无需强行补录；8 台已过保供续保/替换决策。
- **批量采集熔断（2026-10-20 已实现）**：队首 3 台同时判（全 Ping 不通→网络；全 Ping 通但全鉴权失败→密码过期）；**队首前 3 台全 Ping 通则第一道熔断取消，后续 Ping 失败只标记不熔断；未取消时任意连续 3 台 Ping 不通→网络**；主批次结束后对鉴权失败设备重试一轮（它们已 Ping 通过，跳过重复 Ping），仍失败标记人工处理；结束后汇总提示 Ping 失败数与第二轮仍失败数。判定纯函数 `frontend/src/pages/batchPolicy.ts`（`decideInitialWave` / `shouldArmPingBreaker` / `hasThreeConsecutivePingFailures` / `authFailureNames`）；后端 `DeviceConnection._last_error_code` + `collect_device.error_code` + API `error_code` 供前端区分。登录超时仍硬编码 120s。
