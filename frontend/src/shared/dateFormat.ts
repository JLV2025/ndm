/** 公司统一美式日期：MM/DD/YYYY（时间 HH:mm:ss） */

const pad = (n: number) => String(n).padStart(2, '0')

function parseDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value === 'number') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const s = String(value).trim()
  if (!s) return null
  // 纯日期（后端常返回 YYYY-MM-DD），按本地日期解析，避免时区偏移
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
  }
  // SQLite/ISO 时间戳；把空格分隔也归一化
  const normalized = /^\d{4}-\d{2}-\d{2} /.test(s) ? s.replace(' ', 'T') : s
  const d = new Date(normalized)
  return Number.isNaN(d.getTime()) ? null : d
}

export function formatDate(value: string | number | Date | null | undefined): string {
  const d = parseDate(value)
  if (!d) return '—'
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${d.getFullYear()}`
}

export function formatDateTime(
  value: string | number | Date | null | undefined,
  withSeconds = true,
): string {
  const d = parseDate(value)
  if (!d) return '—'
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? `:${pad(d.getSeconds())}` : ''}`
  return `${formatDate(d)} ${time}`
}
