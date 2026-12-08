/** axios 错误 → 可读信息（detail 可能是字符串、数组或对象；工作台错误带 error_code）。 */

export interface ApiErrorInfo {
  status?: number
  message: string
  code?: string
  /** 本地模型不可用时的规则模板兜底（WorkbenchFallback） */
  fallback?: unknown
}

function detailToText(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object' && typeof (item as any).msg === 'string') {
          return (item as any).msg
        }
        try { return JSON.stringify(item) } catch { return String(item) }
      })
      .join('；')
  }
  if (detail && typeof detail === 'object') {
    const obj = detail as Record<string, unknown>
    if (typeof obj.message === 'string') return obj.message
    try { return JSON.stringify(detail) } catch { return String(detail) }
  }
  return ''
}

export function parseApiError(error: unknown): ApiErrorInfo {
  if (!error || typeof error !== 'object') {
    return { message: typeof error === 'string' ? error : '请求失败' }
  }
  const e = error as any
  const status: number | undefined = e.response?.status
  const data = e.response?.data
  const message = detailToText(data?.detail)
    || (typeof data?.message === 'string' ? data.message : '')
    || (typeof e.message === 'string' ? e.message : '')
    || `请求失败${status ? ` (${status})` : ''}`
  return {
    status,
    message,
    code: data?.error_code,
    fallback: data?.fallback,
  }
}
