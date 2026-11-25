import { describe, expect, it } from 'vitest'
import { isoToUsDate, usDateToIso } from '../shared/usDate'

describe('美式日期解析', () => {
  it('mm/dd/yyyy → ISO', () => {
    expect(usDateToIso('12/01/2026')).toBe('2026-12-01')
    expect(usDateToIso('1/2/2026')).toBe('2026-01-02')
  })

  it('拒绝不存在的日期', () => {
    expect(usDateToIso('02/30/2026')).toBeNull()
    expect(usDateToIso('13/01/2026')).toBeNull()
    expect(usDateToIso('00/10/2026')).toBeNull()
    expect(usDateToIso('12/00/2026')).toBeNull()
  })

  it('拒绝格式不符的输入', () => {
    expect(usDateToIso('2026-12-01')).toBeNull()
    expect(usDateToIso('12/01/26')).toBeNull()
    expect(usDateToIso('')).toBeNull()
  })

  it('闰年判断正确', () => {
    expect(usDateToIso('02/29/2024')).toBe('2024-02-29')
    expect(usDateToIso('02/29/2025')).toBeNull()
  })

  it('ISO → mm/dd/yyyy', () => {
    expect(isoToUsDate('2026-12-01')).toBe('12/01/2026')
    expect(isoToUsDate('')).toBe('')
    expect(isoToUsDate('invalid')).toBe('')
  })
})
