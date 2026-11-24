import { describe, expect, it } from 'vitest'
import { formatDate, formatDateTime } from '../shared/dateFormat'

describe('日期格式化（公司美式格式）', () => {
  it('纯日期输出 MM/DD/YYYY', () => {
    expect(formatDate('2026-11-23')).toBe('11/23/2026')
    expect(formatDate('2026-01-05')).toBe('01/05/2026')
  })

  it('时间戳输出 MM/DD/YYYY HH:mm:ss', () => {
    expect(formatDateTime('2026-11-23T08:46:32.399622')).toBe('11/23/2026 08:46:32')
  })

  it('空值或非法值返回 —', () => {
    expect(formatDate('')).toBe('—')
    expect(formatDateTime(null)).toBe('—')
    expect(formatDate('not-a-date')).toBe('—')
  })
})
