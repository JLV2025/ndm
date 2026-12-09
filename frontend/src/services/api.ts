import axios from 'axios'
import type {
  CollectProgressEvent,
  CollectResult,
  Device,
  RetentionApplyResult,
  RetentionPreview,
  RetentionStatus,
} from '../types'

// 生产包由后端同源托管，开发环境由 Vite proxy 转发 —— 统一用相对路径，
// 否则从别的机器访问时请求会打到访问者自己的 localhost:8002
const API_BASE = '/api'

// fetch 与 axios 共用同一基址
const apiUrl = (path: string) => `${API_BASE}${path}`

// 创建 JSON 实例
const apiJson = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

export interface CollectOptions {
  retryRound?: boolean
  loginRetries?: number
  skipPing?: boolean
}

export interface CollectStreamOptions extends CollectOptions {
  onProgress?: (progress: CollectProgressEvent) => void
}

export interface CollectStreamEnvelope {
  success: boolean
  result: CollectResult & { error_code?: string }
  detail?: string
  error_code?: string
}

function buildCollectFormData(
  username: string,
  password: string,
  options?: CollectOptions,
): FormData {
  const formData = new FormData()
  formData.append('username', username)
  formData.append('password', password)
  if (options?.retryRound) {
    formData.append('retry_round', 'true')
    formData.append('login_retries', String(options.loginRetries ?? 5))
  }
  if (options?.skipPing) {
    formData.append('skip_ping', 'true')
  }
  return formData
}

// 设备管理
export const deviceApi = {
  // view: managed（默认，管理体）/ physical（物理成员行，仪表盘清单用）
  list: (view: 'managed' | 'physical' = 'managed') =>
    apiJson.get('/devices/', { params: { view } }),
  get: (name: string) => apiJson.get(`/devices/${name}`),
  add: (device: Device) => apiJson.post('/devices/', device),
  delete: (name: string) => apiJson.delete(`/devices/${name}`),
  update: (name: string, updates: Partial<Device>) => apiJson.patch(`/devices/${name}`, updates),
  listOffline: (days = 30) => apiJson.get('/devices/offline', { params: { days } }),
  deleteOffline: (serial: string) => apiJson.delete(`/devices/offline/${encodeURIComponent(serial)}`),
  search: (params: Record<string, string>) => apiJson.get('/devices/search', { params }),
  batchImport: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return apiJson.post('/devices/batch-import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 30000,
    })
  },
  downloadTemplate: async () => {
    const res = await fetch(apiUrl('/devices/batch-import/template'), { credentials: 'include' })
    if (!res.ok) throw new Error('下载模板失败')
    return res.blob()
  },
}

// 配置收集 — 使用 FormData 发送凭据（需时较长，可能 10-30 秒）
export const collectorApi = {
  // 批量采集并发配置（后端从 settings.yaml 的 collection.max_parallel 读取）
  getSettings: async () => {
    const res = await fetch(apiUrl('/collect/settings'), { credentials: 'include' })
    if (!res.ok) throw new Error(`读取采集并发配置失败 (${res.status})`)
    return res.json() as Promise<{ max_parallel: number }>
  },

  // 保存批量采集并发（写回 settings.yaml）
  updateSettings: async (maxParallel: number) => {
    const res = await fetch(apiUrl('/collect/settings'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ max_parallel: maxParallel }),
      credentials: 'include',
    })
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}))
      const detail = Array.isArray(errData.detail)
        ? errData.detail.map((d: { msg?: string }) => d.msg || '').filter(Boolean).join('; ')
        : errData.detail
      throw new Error(detail || `保存并发配置失败 (${res.status})`)
    }
    return res.json() as Promise<{ max_parallel: number }>
  },

  // Ping 设备检查可达性
  ping: async (deviceName: string, signal?: AbortSignal) => {
    const res = await fetch(apiUrl(`/collect/ping/${deviceName}`), { method: 'POST', signal, credentials: 'include' })
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}))
      throw new Error(errData.detail || `Ping 失败 (${res.status})`)
    }
    return res.json() as Promise<{ reachable: boolean; ip: string; detail: string }>
  },

  // 收集设备配置
  // retryRound=true 仅用于批量第二轮：后端会按 5 次/5 秒重试登录、慢速读取配置、空配置不再二次登录
  collect: async (
    deviceName: string,
    username: string,
    password: string,
    options?: CollectOptions,
  ) => {
    const formData = buildCollectFormData(username, password, options)
    const res = await fetch(apiUrl(`/collect/${deviceName}`), {
      method: 'POST',
      body: formData,
      credentials: 'include',
    })
    const data = await res.json()
    // 后端返回 success: false 表示收集失败；error_code 供批量熔断区分鉴权失败
    if (!data.success) {
      const err = new Error(data.detail || `收集失败 (${data.error || '未知错误'})`) as Error & { code?: string }
      err.code = data.error_code || data.result?.error_code || 'collect_failed'
      throw err
    }
    return data
  },

  // 批量采集：SSE 流式返回进度 + 最终结果；每台设备只占一条连接，
  // 避免 6 并发时 6 条长请求把浏览器的进度轮询连接全部挤掉。
  collectStream: async (
    deviceName: string,
    username: string,
    password: string,
    options?: CollectStreamOptions,
  ): Promise<CollectStreamEnvelope> => {
    const formData = buildCollectFormData(username, password, options)
    const res = await fetch(apiUrl(`/collect/${deviceName}/stream`), {
      method: 'POST',
      body: formData,
      credentials: 'include',
    })
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}))
      throw new Error(errData.detail || `收集失败 (${res.status})`)
    }
    if (!res.body) throw new Error('浏览器不支持流式收集')

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let final: CollectStreamEnvelope | null = null

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop() || ''
      for (const part of parts) {
        const dataLine = part.split('\n').find((line) => line.startsWith('data: '))
        if (!dataLine) continue
        let payload: {
          progress?: CollectProgressEvent
          success?: boolean
          result?: CollectResult & { error_code?: string }
          detail?: string
          error_code?: string
        }
        try {
          payload = JSON.parse(dataLine.slice(6))
        } catch {
          continue
        }
        if (payload.progress) options?.onProgress?.(payload.progress)
        if (payload.success !== undefined) {
          final = {
            success: payload.success,
            result: (payload.result || {
              name: deviceName,
              ip: '',
              status: 'failed',
            }) as CollectStreamEnvelope['result'],
            detail: payload.detail,
            error_code: payload.error_code,
          }
        }
      }
    }

    if (!final) throw new Error('收集结束但未收到结果')
    if (!final.success) {
      const err = new Error(
        final.detail || `收集失败 (${final.result?.error || '未知错误'})`,
      ) as Error & { code?: string }
      err.code = final.error_code || final.result?.error_code || 'collect_failed'
      throw err
    }
    return final
  },

}

// 数据清理
export const retentionApi = {
  status: () => apiJson.get('/retention/status').then(r => r.data as RetentionStatus),
  preview: (weeks?: number) =>
    apiJson.get('/retention/preview', { params: weeks ? { weeks } : undefined })
      .then(r => r.data as RetentionPreview),
  apply: (weeks: number) =>
    apiJson.post('/retention/apply', { weeks, confirm: true })
      .then(r => r.data as RetentionApplyResult),
  saveSettings: (data: { weeks: number; min_free_gb: number; min_free_percent: number }) =>
    apiJson.put('/retention/settings', data).then(r => r.data),
}

// 数据文件
export const dataApi = {
  getFile: (deviceName: string, week: string, filename: string) =>
    apiJson.get(`/data/${deviceName}/${week}/${filename}`),
  getFilesList: (deviceName: string, week: string) =>
    apiJson.get(`/data/${deviceName}/${week}/files`),
  getDeviceWeeks: (deviceName: string) =>
    apiJson.get(`/data/${deviceName}/weeks`),
  getCollection: (deviceName: string, week: string) =>
    apiJson.get(`/data/${deviceName}/${week}/collection`),
  getRawData: (deviceName: string, week: string, dataType: string) =>
    apiJson.get(`/data/${deviceName}/${week}/raw/${dataType}`),
}

// 拓扑图
export const topologyApi = {
  getTopology: (deviceName: string): Promise<{ device_name: string; neighbors: any[]; endpoints: any[]; network_devices: any[]; stack_members?: string[]; member_neighbors?: Record<string, any[]> }> =>
    apiJson.get(`/topology/${encodeURIComponent(deviceName)}`).then(res => res.data),

  getLocationTopology: (location: string): Promise<import('../types/topology').LocationTopologyData> =>
    apiJson.get(`/topology/location/${encodeURIComponent(location)}`).then(res => res.data),

  getLocationStp: (location: string): Promise<import('../types/topology').StpTopologyData> =>
    apiJson.get(`/topology/location/${encodeURIComponent(location)}/stp`).then(res => res.data),
}

// 告警
export const alertsApi = {
  list: (params?: Record<string, string | number | boolean>) =>
    apiJson.get('/alerts', { params }),
  summary: () => apiJson.get('/alerts/summary'),
  markRead: (id: number) => apiJson.put(`/alerts/${id}/read`),
  resolve: (id: number) => apiJson.put(`/alerts/${id}/resolve`),
  // 全部清除：过滤参数与 list 一致（页面上看到什么就清除什么）
  resolveAll: (params?: Record<string, string | number | boolean>) =>
    apiJson.put('/alerts/resolve-all', null, { params }),
  getSuggestion: (id: number) => apiJson.get(`/alerts/${id}/suggestion`),
}

// 报告
export const reportsApi = {
  softwareVersions: (params?: { device_type?: string; location?: string }) =>
    apiJson.get('/reports/software-versions', { params }),
  portTrend: (deviceName: string, portName: string, weeks = 8) =>
    apiJson.get('/reports/port-trend', { params: { device_name: deviceName, port_name: portName, weeks } }),
  bandwidthSummary: (params?: { location?: string }) =>
    apiJson.get('/reports/bandwidth-summary', { params }),
}


// 日志分析
export const logApi = {
  getTree: (params?: { week?: string }) =>
    apiJson.get('/logs/tree', { params }),
  getLogs: (deviceName: string, params?: { week?: string; severity?: string; limit?: number }) =>
    apiJson.get(`/logs/${deviceName}`, { params }),
  analyze: (logIds: number[], deviceName: string) =>
    apiJson.post('/logs/analyze', { log_ids: logIds, device_name: deviceName }),
  history: (limit?: number) =>
    apiJson.get('/logs/analysis-history', { params: { limit } }),
}

// LLM 配置
export const llmApi = {
  getSettings: () => apiJson.get('/settings/llm'),
  saveSettings: (data: { timeout: number; providers: any[] }) =>
    apiJson.put('/settings/llm', data),
}

// 配置审计（规则库 / 单台审计 / 全量入库 / 规则编辑）
export const auditApi = {
  /** 规则库概览（含已停用规则——标准页要能重新启用） */
  ruleset: (): Promise<import('../types').AuditRuleset> =>
    apiJson.get('/audit/ruleset').then(res => res.data),

  /**
   * 单台设备的即时审计（不落库）。
   * 返回体里带**配置原文**——面板必须渲染这一份：标红只认行号，
   * 而行号只对同一份文本有意义（磁盘上的 .raw 是 CRLF，与库里全文行号对不上）。
   */
  device: (name: string): Promise<import('../types').AuditEnvelope> =>
    apiJson.get(`/audit/device/${encodeURIComponent(name)}`).then(res => res.data),

  /** 导出报告（服务端渲染，前端不拼） */
  exportReport: async (name: string, format: 'md' | 'json' = 'md'): Promise<Blob> => {
    const res = await fetch(
      apiUrl(`/audit/device/${encodeURIComponent(name)}/export?format=${format}`),
      { credentials: 'include' })
    if (!res.ok) throw new Error(`导出失败 (${res.status})`)
    return res.blob()
  },

  /** 全网审计并入库（实测 36 台约 0.9 秒，同步返回） */
  run: (trigger: 'manual' | 'scheduled' | 'post_collect' = 'manual') =>
    apiJson.post('/audit/run', null, { params: { trigger } }).then(res => res.data),

  runs: (limit = 20) => apiJson.get('/audit/runs', { params: { limit } }).then(res => res.data),
  runDetail: (id: number, params?: { level?: string; device?: string; rule?: string }) =>
    apiJson.get(`/audit/runs/${id}`, { params }).then(res => res.data),

  /** 按发现看设备：某次运行按规则聚合（命中台数 + 设备名单，按台数降序） */
  byRule: (id: number): Promise<import('../types').AuditByRule> =>
    apiJson.get(`/audit/runs/${id}/by-rule`).then(res => res.data),

  /**
   * 编辑一条规则并写回来源文件（保留注释）。
   * 传 base_hash 做乐观锁；停用规则必须带 superseded_by 或 disabled_reason。
   */
  updateRule: (ruleId: string, patch: Record<string, unknown>) =>
    apiJson.put(`/audit/standards/rule/${encodeURIComponent(ruleId)}`, patch).then(res => res.data),

  // ---- 例外登记（已批准的偏离） ----

  /** 例外登记表（含推导状态、规则标题、剩余天数）。state: active/expiring/expired/revoked */
  exceptions: (state?: string): Promise<import('../types').AuditExceptionsResponse> =>
    apiJson.get('/audit/exceptions', { params: state ? { state } : undefined }).then(res => res.data),

  /** 登记一条例外（到期日缺省 = 批准日 + 180 天）；传 base_hash 做乐观锁 */
  createException: (body: Record<string, unknown>) =>
    apiJson.post('/audit/exceptions', body).then(res => res.data),

  /** 续期 / 改理由（改 scope/rule_id 等于换一条，须撤销后重登记） */
  updateException: (id: string, patch: Record<string, unknown>) =>
    apiJson.put(`/audit/exceptions/${encodeURIComponent(id)}`, patch).then(res => res.data),

  /** 撤销（软删除：写 revoked 块，历史审计可追溯） */
  revokeException: (id: string, body: { by: string; reason: string; base_hash?: string }) =>
    apiJson.post(`/audit/exceptions/${encodeURIComponent(id)}/revoke`, body).then(res => res.data),

  // ---- 趋势与历史 ----

  /** 趋势序列：每周取该周最后一次运行（本周无运行则该周不出现） */
  trends: (weeks = 26, site?: string): Promise<import('../types').AuditTrends> =>
    apiJson.get('/audit/trends', { params: { weeks, site: site || undefined } }).then(res => res.data),

  /** 收敛/恶化榜：缺省对比最新周与上一周（数据不足时返回 reason） */
  trendDiff: (fromRun?: number, toRun?: number): Promise<import('../types').AuditTrendDiff> =>
    apiJson.get('/audit/trends/diff', {
      params: { from_run: fromRun, to_run: toRun },
    }).then(res => res.data),

  /** AI 单台专家简报（把该设备的确定性结论讲成人话；不落库） */
  briefingDevice: (name: string): Promise<import('../types').AuditBriefing> =>
    apiJson.post(`/audit/device/${encodeURIComponent(name)}/briefing`).then(res => res.data),

  /** AI 全网简报；缺省用最新一次运行 */
  briefingNetwork: (runId?: number): Promise<import('../types').AuditBriefing> =>
    apiJson.post('/audit/briefing', null, { params: { run_id: runId } }).then(res => res.data),
}

// 批量执行 — 命令下发（预检 → 逐台执行 → 历史留痕）
// 用 fetch + FormData（与采集一致：凭据不进 JSON、不进日志、不落盘）
export const batchApi = {
  /** 命令预检（黑名单三态）。执行前服务端还会再查一次，前端预检只是提前告知 */
  check: (text: string): Promise<import('../types').BatchCheckResult> =>
    apiJson.post('/batch/check', { text }).then(res => res.data),

  /** 对单台设备执行（前端逐台调用，编排在页面侧；单台失败不影响队列） */
  execute: async (p: {
    device_name: string; username: string; password: string; text: string
    mode: 'show' | 'config'; save: boolean; batch_id: string; total: number; note?: string
  }): Promise<import('../types').BatchExecuteResult> => {
    const fd = new FormData()
    fd.append('device_name', p.device_name)
    fd.append('username', p.username)
    fd.append('password', p.password)
    fd.append('text', p.text)
    fd.append('mode', p.mode)
    fd.append('save', p.save ? '1' : '0')
    fd.append('batch_id', p.batch_id)
    fd.append('total', String(p.total))
    fd.append('note', p.note || '')
    const res = await fetch(apiUrl('/batch/execute'), {
      method: 'POST', body: fd, credentials: 'include',
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.detail || `执行请求失败 (${res.status})`)
    return data
  },

  history: (limit = 20): Promise<{ batches: import('../types').BatchRun[] }> =>
    apiJson.get('/batch/history', { params: { limit } }).then(res => res.data),

  historyDetail: (batchId: string): Promise<import('../types').BatchHistoryDetail> =>
    apiJson.get(`/batch/history/${encodeURIComponent(batchId)}`).then(res => res.data),

  remove: (batchId: string) =>
    apiJson.delete(`/batch/history/${encodeURIComponent(batchId)}`).then(res => res.data),
}

// 设备生命周期（EoL / 保修期）—— 手工登记为主，Cisco EoX 可自动刷新
export const lifecycleApi = {
  device: (name: string): Promise<import('../types').DeviceLifecycle> =>
    apiJson.get(`/lifecycle/device/${encodeURIComponent(name)}`).then(res => res.data),

  /** 生命周期页：全部物理设备（成员 + 单机）一行一台，每行带三色状态 */
  listPhysical: (): Promise<{ devices: import('../types').PhysicalLifecycleRow[] }> =>
    apiJson.get('/lifecycle/physical').then(res => res.data),

  /** 逐序列号保存保修期（source=manual + 核实人） */
  saveDevice: (name: string, rows: { serial: string; warranty_end: string; note?: string }[],
               verifiedBy: string) =>
    apiJson.put(`/lifecycle/device/${encodeURIComponent(name)}`,
      { rows, verified_by: verifiedBy }).then(res => res.data),

  /** 批量粘贴导入：每行 `序列号,到期日[,备注]`；未匹配的原样回显 */
  importText: (text: string, verifiedBy: string): Promise<import('../types').LifecycleImportResult> =>
    apiJson.post('/lifecycle/import', { text, verified_by: verifiedBy }).then(res => res.data),

  /** 型号 EoL 当前登记（编辑预填；保存是整条覆盖，不回填会丢公告/链接/备注）。
      型号走查询参数：型号含 "/"（CISCO2951/K9），放路径会被 uvicorn 解码成路径分隔符（bug-298）。 */
  model: (model: string): Promise<{ model: import('../types').LifecycleModelEol }> =>
    apiJson.get('/lifecycle/model', { params: { model } }).then(res => res.data),

  /** 手工登记型号 EoL（覆盖已有记录）—— 型号是查询参数，原因同 model() */
  saveModel: (model: string, patch: Record<string, unknown>) =>
    apiJson.put('/lifecycle/model', patch, { params: { model } }).then(res => res.data),

  /** 按型号刷新 Cisco EoX（未配凭据 → 400 + 可读原因） */
  refresh: (force = false) =>
    apiJson.post('/lifecycle/refresh', null, { params: { force } }).then(res => res.data),

  overview: (): Promise<{ devices: import('../types').LifecycleOverviewRow[]; refresh: import('../types').LifecycleRefreshStatus }> =>
    apiJson.get('/lifecycle/overview').then(res => res.data),
}

// 修复工作台：会话凭证走 X-Session-Id 请求头（不进 URL）
const withSession = (sessionId: string) => ({
  headers: { 'X-Session-Id': sessionId },
})

export const workbenchApi = {
  login: (payload: {
    device_name: string
    username: string
    password: string
    enable_password?: string
    force?: boolean
  }): Promise<import('../types').WorkbenchLoginResponse> =>
    apiJson.post('/session/login', payload).then(res => res.data),

  // 加时间戳参数强制绕过浏览器缓存：曾出现 410 被缓存后新会话也拿到 410
  status: (id: string): Promise<{ session: import('../types').WorkbenchSession }> =>
    apiJson.get('/session/status',
      { ...withSession(id), params: { _t: Date.now() } }).then(res => res.data),

  config: (id: string): Promise<import('../types').WorkbenchConfigResponse> =>
    apiJson.get('/session/config',
      { ...withSession(id), params: { _t: Date.now() } }).then(res => res.data),

  check: (text: string, mode: 'show' | 'config'): Promise<import('../types').WorkbenchCheckResponse> =>
    apiJson.post('/session/check', { text, mode }).then(res => res.data),

  execute: (id: string, payload: { text: string; mode: 'show' | 'config'; save: boolean }):
    Promise<import('../types').WorkbenchCommandResult> =>
    apiJson.post('/session/execute', payload, withSession(id)).then(res => res.data),

  heartbeat: (id: string): Promise<{ session: import('../types').WorkbenchSession }> =>
    apiJson.post('/session/heartbeat', null, withSession(id)).then(res => res.data),

  close: (id: string): Promise<{ closed: boolean; session_id: string; already_closed: boolean }> =>
    apiJson.post('/session/close', null, withSession(id)).then(res => res.data),

  /** AI 检查输入命令与设备输出（仅本地模型） */
  commandCheck: (id: string, payload: {
    commands_text: string
    mode: 'show' | 'config'
    output?: string
    error_text?: string
  }): Promise<import('../types').WorkbenchCommandCheck> =>
    apiJson.post('/session/command-check', payload,
      { ...withSession(id), timeout: 90000 }).then(res => res.data),

  /** 本地模型可能较慢（默认 45s 超时），前端给 90s */
  remediation: (id: string, payload: {
    finding_key: string
    config_hash: string
    ruleset_hash: string
    exceptions_hash: string
  }): Promise<import('../types').WorkbenchSuggestion> =>
    apiJson.post('/session/remediation', payload,
      { ...withSession(id), timeout: 90000 }).then(res => res.data),
}

export default apiJson
