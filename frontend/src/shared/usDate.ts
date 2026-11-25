/**
 * 公司统一美式日期：显示 mm/dd/yyyy，内部/接口使用 ISO（YYYY-MM-DD）。
 * 解析严格校验真实日期（含闰年），不合法返回 null。
 */
const US_DATE_RE = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function usDateToIso(text: string): string | null {
  const m = US_DATE_RE.exec(text)
  if (!m) return null

  const month = Number(m[1])
  const day = Number(m[2])
  const year = Number(m[3])
  if (month < 1 || month > 12 || day < 1) return null

  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null
  }

  return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function isoToUsDate(iso: string): string {
  const m = ISO_DATE_RE.exec(iso)
  if (!m) return ''
  return `${m[2]}/${m[3]}/${m[1]}`
}
