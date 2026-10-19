# NDM 2.9.28 代码审查报告

| 项 | 值 |
|---|---|
| 审查日期 | 2026-10-19 |
| 项目版本 | 2.9.28（`git 25c0603`，master，工作区干净） |
| 规模 | 后端 112 个 py / 21,448 行；前端 54 个 ts(x) / 15,565 行 |
| 方法 | 静态阅读 + 现有测试套件实跑 + 只读探针查线上 DB/数据目录/git 历史 |
| 未做 | 真机 SSH 采集行为验证、前端运行时性能 profiling、并发压力测试、bandit/npm audit 扫描 |

## 一句话结论

工程质量底子好（47 个测试文件 / 618 用例、20 版数据库迁移、分层保留策略、审计引擎 + 豁免库、GitNexus 索引），问题集中在**边界**：鉴权、静默失败、时间预算。修完 P0 三项即消除"局域网任意主机接管 + 全库可下载 + 远程访问必坏"。

| 级别 | 数量 | 含义 |
|---|---|---|
| P0 | 3 | 安全暴露 / 功能性缺陷，建议立刻修 |
| P1 | 4 | 会导致数据丢失、卡死、无法验证的架构问题 |
| P2 | 4 | 增长与可维护性，随迭代逐步处理 |

## 二、已核查排除项（不必再花时间）

这些怀疑点验证后**不成立**，列出来避免重复投入：

1. **SQL 注入**：全项目 7 处 `execute(f"...")`（`database.py:462/525/591`、`file_manager.py:197/204/209/217/225`、测试辅助 3 处）全部是字面量列名，或仅展开 `?` 占位符；用户输入一律走参数绑定。
2. **密钥泄漏进 git**：`config/settings.yaml` 虽在 6 个历史提交中被跟踪过，逐个 `git show` 检查，**任何版本都不含** `sk-` 密钥；`settings.example.yaml` 全程干净。当前文件已 gitignore（`.gitignore:50`）。
3. **SQLite 线程安全**：`storage/database.py:48-57` 用 `threading.local()` 每线程独立连接，配置正确；`foreign_keys=ON`、`journal_mode=WAL` 均在 `_create_connection`（`:73-81`）设置。
4. **阻塞 IO 处理**：采集主链路已经用对 `asyncio.to_thread`（`api/collector.py:160`）、SSE 进度用 `asyncio.sleep`（`api/collector.py:59`）、AI 简报也已 `to_thread`（`api/audit.py:255/271`）。问题只是**局部漏用**，不是模式缺失。
5. **保留策略缺失**：`storage/file_manager.py` 有完整分层策略（周目录 16 周 + 月度归档 + DB 配置/日志各留 2 次）并被调用，不是"没做"，是"跑了但失败被吞"（见 P1-4）。

## 三、P0

### P0-1 鉴权形同虚设，服务却在 `0.0.0.0` 上

**现象**：13 个 router 全部裸挂载，没有任何路由依赖鉴权；登录接口接受任意非空用户名并发放可预测的 `mock_token_` 前缀 token，且没有任何代码校验该 token。

**证据**
- `backend/main.py:80-92` — 13 行 `app.include_router(...)`，**无一处** `dependencies=`；
- `backend/api/auth.py:63-65` — `get_current_user` 只检查 `token.startswith("mock_token_")`，随后直接返回 `TokenData(username="admin", ...)`；
- `backend/api/auth.py:58-60` — `verify_password` 是 `plain_password == hashed_password` 明文比较；
- 全项目（auth.py 之外）`Depends(` 出现 **0 次**；
- `backend/main.py:146` — `uvicorn.run(app, host="0.0.0.0", port=8002)`。

**影响**：局域网内任意主机可匿名执行：
- `POST /api/batch/execute` → 向交换机下发任意 CLI，含 `send_config_set` 与可选 `write memory`；
- `DELETE /api/devices/{name}`、`PATCH /api/devices/{name}`；
- `PUT /api/logs/settings/llm` → 重写 `config/settings.yaml`（含 LLM 供应商与密钥字段）。

对内部网络工具，这等价于把配置写入能力开放给全体网段。

**建议最小修法**
1. `app.include_router(..., dependencies=[Depends(get_current_user)])`，或统一挂到 `app.router` 一次；
2. 默认 `host="127.0.0.1"`，host/port 读 settings，需要局域网访问时显式开启；
3. 若确认是单人内网工具，另一条可接受的路线是**删掉整个 auth 模块**并在 README 明确"无内建鉴权，请部署在内网/反向代理之后"—— 现状是最坏组合：有鉴权外观、无鉴权实效。

**工作量**：约 15 行 + 一条配置项。

### P0-2 `/data` 静态目录裸奔，全库配置与数据库可下载

**现象**：`data/` 目录整体挂成未鉴权静态目录。

**证据**
- `backend/main.py:73` — `app.mount("/data", StaticFiles(directory=data_root), name="data")`；
- 实测该目录内容：`ndm.db` 49.5 MB、`ndm.db-wal` 5.3 MB、`ndm.db.bak-20260922-1550` 25.5 MB；
- 采集产物 `data/<设备>/<周>/running-config.raw` 内含 `user ... password ciphertext ...`、`radius-server host ... key ciphertext ...`、`clearpass-password ciphertext` 等敏感行。

**影响**：`GET /data/ndm.db` 即可下载全部历史（80 台设备、1049 次采集、35,893 条审计发现）；备份文件同样暴露。配合 P0-1，攻击面叠加。

**建议最小修法**：删除该 mount；文件统一走已有的 `/api/data/...` 路由并挂鉴权；`ndm.db` 与 `.bak-*` 备份移出 `data_root`。

**工作量**：约 10 行 + 一次目录迁移。

### P0-3 生产构建把 API 基址写死成 `localhost`

**现象**：生产环境下前端直连 `http://localhost:8002/api`。

**证据**
- `frontend/src/services/api.ts:4` — `const API_BASE = import.meta.env.PROD ? 'http://localhost:8002/api' : '/api'`。

**影响**：生产包由 `main.py` 同源托管（`/` 返回 `dist/index.html`），本可全部走相对路径。一旦别的机器用 `http://<主机IP>:8002` 访问，浏览器会把请求打到**访问者自己**的 8002 端口 → 整站接口失败。当前 `0.0.0.0` 绑定实际上只对单机可用。

**建议最小修法**：`const API_BASE = '/api'`（开发环境的 Vite proxy 已覆盖）。

**工作量**：1 行。

## 四、P1

### P1-1 采集写库失败仍返回 success —— 静默数据丢失

**证据**
- `services/collector_service.py:1261` `_save_to_sqlite(...)`，失败分支 `:1600` 返回 `{"status": "error", "error": ...}`；
- 调用方 `_save_data` 只 `print()` 一行（`:1857` `[SQLite] 双轨写入失败（不影响文件存储）`），**不向上传递**；
- `collect_device` 不检查该返回值，仍返回 `status: success`；
- `storage/database.py:73-81` 只设 `journal_mode` / `foreign_keys`，**全项目无 `busy_timeout`** → 遇写锁立即 `database is locked`（默认 0 重试），该异常被吞。
- 配置项 `collection.max_parallel` 无人读取，采集并发无闸门，两个采集线程互撞的概率真实存在。

**影响**：文件写入成功、DB 写入失败时，界面显示采集成功，但端口快照/邻接/日志/审计数据缺失；由于审计与趋势都读 DB，症状表现为"某些设备统计数据忽然没有"，极难定位。

**建议最小修法**
1. `_create_connection` 增加 `PRAGMA busy_timeout=30000`；
2. `_save_to_sqlite` 的错误状态向外传递，`collect_device` 返回 `status: partial` 并在结果中带 `db_error`；
3. 前端结果卡片区分 `success` / `partial` / `failed`。

**工作量**：约 30 行。

### P1-2 异步端点内跑阻塞 HTTP，拖死整个事件循环

**证据**
- `api/logs.py:189` `async def analyze_device_logs(...)`，在 `:231` 直接调用 `analyze_logs(...)`；
- `services/log_analyzer.py:241` `requests.post(url, ..., timeout=...)`，且按 provider 顺序串行，`settings.yaml` 中 `llm.timeout: 30` → 单请求最坏 60 秒；
- 对照：同仓 `api/audit.py:241-255` 已明确注释「LLM 调用是阻塞 IO —— 放 to_thread」，说明模式已被团队掌握，此处属漏用。

**影响**：分析期间事件循环被占满，**同进程的 SSE 采集进度流（`api/collector.py:39-61`）和其他所有请求一起卡住**，表现为整个界面无响应。

**建议最小修法**：`await asyncio.to_thread(analyze_logs, ...)`；`api/audit.py:185-196` 的 `run_audit` 同样处理（当前同步内联执行全量审计）。

**工作量**：约 5 行。

### P1-3 测试套件无法运行（618 项，收集阶段即失败）

**证据**（实测）
```
collected 618 items / 1 error
tests\test_lifecycle_api.py  RuntimeError:
  The starlette.testclient module requires the httpx2 package to be installed.
```
- venv 内 `starlette 1.2.1` + `fastapi 0.136.3`；`httpx` 与 `httpx2` **均未安装**；
- `backend/requirements.txt` 全部使用 `>=` 下限，无 `constraints.txt` / 无锁文件；仓库**没有** `.github/`，无 CI。

**影响**：618 个用例（含 47 个测试文件、真实路由回归用例）目前**一项都跑不到**。项目测试文化的投入暂时无法兑现，任何回归都无法被自动发现。

**建议最小修法**
1. `pip install httpx2`（或按 starlette 版本锁定 `httpx`），先让套件跑起来；
2. `pip freeze > backend/constraints.txt`，未来 `pip install -r requirements.txt -c constraints.txt`；
3. 加一个最小 CI（跑 `pytest` + `npm run test:run` + `tsc --noEmit`）。

**工作量**：环境 + 配置，无业务代码改动。

### P1-4 保留策略在采集请求内执行，失败完全静默

**证据**
- `services/collector_service.py:1080-1090` — 每次采集后调用 `run_retention(data_root, conn=get_db())`；
- `storage/file_manager.py:140/158-159/275` — 归档失败写入 `result["errors"]`，但调用方仅在 `archived/deleted/config_cleared/stp_deleted` 非零时打印，**纯错误场景一行日志都没有**；
- 实测残留：`data/BJDD1SWI01/` 仍保留 2026-26、2026-27 等 18 个周目录（`WEEKLY_KEEP=16`），`archive/` 下只有 `2026-M06` 一个目录 → 归档从未真正生效；
- 该函数在用户请求路径内执行不可逆 `shutil.rmtree`（`file_manager.py:156`）。

**影响**：磁盘增长不受控（当前 `data/` 含 49 MB DB + 37 台设备原始配置 + 25 MB 备份）；且删除动作发生在交互请求里，一旦保留规则写错，无法在请求返回前发现。

**建议最小修法**：保留策略从采集链路移出，改由 `scripts/retention.py` / 审计调度器触发；`errors` 无条件记录到日志。注意：修复归档前**先确认这 2 个超期周目录是否可以删**，规则生效会立即清掉它们。

**工作量**：约 20 行 + 一次人工确认。

## 五、P2

### P2-1 审计/batch 数据无上限增长，且全项目没有日志框架

- `audit_findings` 35,893 行，正文合计约 1.1 MB（75 轮审计，其中 66 轮为 `post_collect`，均值 479 条/轮），`storage/file_manager.py:168` 的 `prune_db` 只处理 `collections.running_config` / `collections.startup_config` / `device_logs` / `stp_snapshots`（SQL 见 `file_manager.py:201-225`），**不碰审计发现**；
- `batch_results.output` 按设计不截断（`database.py:775` 建表注释「命令输出（不截断）」）；
- 全项目约 90 处 `print()`，无 `logging` 配置、无文件 handler、无轮转 → 采集失败只存在于控制台滚动缓冲区。

**建议**：审计发现按轮次保留（如保留最近 N 轮或最近 90 天）；`batch_results.output` 截断到固定上限并旁挂完整文件；配一个 `RotatingFileHandler` 根 logger。

### P2-2 审计/生命周期写入失败留悬挂事务与僵尸状态

- `analyzers/compliance/runner.py:31` 先插入 `status='running'` 行，`:90` 才 `db.commit()`，中间无 `except` → 异常时事务未回滚、状态行永远停在 `running`（而 schema 已定义 `failed` 状态却从未写入）；
- `api/lifecycle.py:90-96` — 循环内 `upsert_warranty`，`commit` 在循环之后，中途 `ValueError` 直接抛出，无 `rollback`。

**建议**：`try/except` + `db.rollback()` + 置 `status='failed'`。

### P2-3 前端：零测试、单包 1.63 MB、i18n 不完整

- **0 个测试文件**：`vitest` + `jsdom` + `@testing-library/react` 全部已装（`package.json`），无任何 `*.test.ts(x)`；
- **单包 1.63 MB**：`dist/assets/index-CGsW0shz.js` 1,634 KB（`dist` 合计 3,216 KB），无路由级 `lazy()` 分割；MUI + recharts + @xyflow + html-to-image 全在主包；
- **i18n 漂移**：`zh.ts` 721 键 / `en.ts` 720 键，`detail.dataBasedOn` 仅存在于中文；
- **427 行硬编码中文**散在 32 个 `.tsx`（切英文后仍显示中文）；
- **无 ESLint / Prettier**（devDependencies 与仓库均无配置），`any` 出现 38 处。

**建议**：先给纯函数补测试（解析器/格式化工具收益最高）；路由级 `React.lazy` + 手动 chunk；加一个 i18n 键集合一致性测试（几行即可永久防漂移）；ESLint 最小配置 + `no-explicit-any` warning。

### P2-4 超大模块，接缝已明确

| 文件 | 行数 | 混杂职责 | 建议拆分 |
|---|---|---|---|
| `services/collector_service.py` | 1,870 | 各平台文本解析器、设备 IO 编排、邻接/LAG 组装、SQLite 持久化（含 8 步事务） | `collectors/parsers.py` + `storage/collection_writer.py` |
| `storage/database.py` | 922 | 连接与 pragma 策略、20 个迁移函数、种子数据、YAML 导入 | `storage/migrations.py` + `storage/seed.py` |
| `api/topology.py` | 1,226 | 多种拓扑视图 + Visio 导出耦合 | 按视图拆分 router |

## 六、数据快照（只读探针，2026-10-19）

```
DB: data/ndm.db 49.5 MB, journal_mode=wal, 21 张表
  port_snapshots   59,454      audit_findings   35,893
  device_logs      11,529      neighbors         7,122
  stp_snapshots     2,494      collections       1,049
  validation_results 1,049     config_changes      906
  alerts              587      devices              80
  audit_runs           75      schema_version       20
后端测试：47 文件 / 618 用例，收集阶段 1 error（httpx2 缺失）
前端测试：0
前端产物：index-*.js 1,634 KB（dist 合计 3,216 KB）
i18n：zh 721 键 / en 720 键 / 硬编码中文 427 行（32 文件）
死配置：ssh_timeout{connect,read,write}、collection.max_parallel（代码中无读取点）
实际超时：单设备 120s 硬编码；单命令 read_timeout 40-60s；无总预算、无取消
```

## 七、建议实施批次

| 批 | 内容 | 涉及 | 量级 | 风险 |
|---|---|---|---|---|
| A | `busy_timeout` + 写库失败外传 + 根 logger | 后端 | ~30 行 | 低 |
| B | router 鉴权 + 绑 127.0.0.1 + 去 `/data` mount | 后端 + 部署 | ~15 行 | 中（会改变局域网访问方式，需同步文档） |
| C | `api.ts` 相对路径 | 前端 | 1 行 | 低 |
| D | `httpx2` + `constraints.txt` + 最小 CI | 环境/配置 | 无业务改动 | 低 |
| E | 本地 LLM provider 接入 + 死配置接线 | 后端 | ~40 行 | 中 |

**A/C/D 可以并行**且彼此无冲突。**B 建议单独一批**，因为它改变访问方式，需要同时更新 `README.md` / `NDM用户使用文档.html` / `start.bat` 提示。

## 八、附带收益：本地 LLM 接入

AI 简报与日志分析走 `settings.yaml` 的 provider 链（`services/audit_briefing.py:44-61`，OpenAI 兼容 `/chat/completions`），默认指向 `https://api.deepseek.com/v1`，**在企业内网/VPN 环境下不可用**。

代码本身支持任意 `base_url` 与 `LLM_API_KEY_N` 环境变量覆盖（`log_analyzer.py:182` 已实现）。把 provider 指向本地推理端点（如 `http://127.0.0.1:8080/v1`）即可让这两个功能在内网工作，**零代码改动**，只需一条配置。若本地模型质量不足，可保留云端 provider 作为第二顺位（现有代码就是顺序降级策略）。

## 九、决策清单

- [ ] P0-1 鉴权：修（挂依赖 + 绑回环）／ 或删模块并在文档声明无鉴权
- [ ] P0-2 `/data` mount：删，改走鉴权路由
- [ ] P0-3 `api.ts`：改相对路径
- [ ] P1-1 `busy_timeout` + 结果状态外传
- [ ] P1-2 LLM/审计调用改 `to_thread`
- [ ] P1-3 `httpx2` + 锁文件 + CI
- [ ] P1-4 保留策略移出请求路径（**注意会立即清理 2 个超期周目录**）
- [ ] P2-1 审计数据保留 + 日志框架
- [ ] P2-2 事务失败处理
- [ ] P2-3 前端测试/分包/i18n 护栏
- [ ] P2-4 模块拆分
- [ ] 附加：本地 LLM provider

## 十、附录：复现命令

```powershell
# 测试套件现状（需要先修 P1-3 才能跑）
cd F:\projects\ndm\backend
..\venv\Scripts\python.exe -m pytest -q

# 未鉴权访问验证（服务在跑时）
curl.exe -s -o NUL -w "%{http_code}`n" http://127.0.0.1:8002/data/ndm.db   # 200 = 暴露
curl.exe -s http://127.0.0.1:8002/api/devices/                            # 无 token 也 200

# DB 增长观察
..\venv\Scripts\python.exe -c "import sqlite3;c=sqlite3.connect(r'file:F:/projects/ndm/data/ndm.db?mode=ro',uri=True);print([(t,c.execute(f'select count(*) from {t}').fetchone()[0]) for t in ('audit_findings','port_snapshots','device_logs')])"

# 前端包体
Get-ChildItem F:\projects\ndm\frontend\dist\assets\*.js | Sort-Object Length -Descending |
  Select-Object -First 3 Name, @{n='KB';e={[int]($_.Length/1KB)}}
```

---

**审查范围说明**：本报告只覆盖静态代码、现有测试、线上数据库与数据目录、git 历史四项证据来源。未做真机采集验证、前端运行时性能测量、并发压测、依赖漏洞扫描；这些项目若需结论，应另开一轮。
