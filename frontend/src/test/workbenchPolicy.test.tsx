import { describe, expect, it } from 'vitest'
import {
  formatRemaining,
  groupSuggestedCommands,
  safeCommandsForFill,
} from '../pages/workbenchPolicy'
import { buildLineFindingsMap, findingColor } from '../shared/auditFindings'
import { parseApiError } from '../shared/apiError'
import type { WorkbenchSuggestedCommand } from '../types'

function command(overrides: Partial<WorkbenchSuggestedCommand> = {}): WorkbenchSuggestedCommand {
  return {
    command: 'show clock',
    explanation: '查看时间',
    risk: 'low',
    mode: 'show',
    check: { blocked: false, warnings: [], blocked_reason: '' },
    ...overrides,
  }
}

describe('workbenchPolicy', () => {
  it('formatRemaining 覆盖 0/59/3600/3661', () => {
    expect(formatRemaining(0)).toBe('00:00')
    expect(formatRemaining(59)).toBe('00:59')
    expect(formatRemaining(3600)).toBe('1:00:00')
    expect(formatRemaining(3661)).toBe('1:01:01')
    expect(formatRemaining(-5)).toBe('00:00')
  })

  it('groupSuggestedCommands 按模式分组并保持顺序', () => {
    const grouped = groupSuggestedCommands([
      command({ command: 'show clock', mode: 'show' }),
      command({ command: 'ntp server 1.1.1.1', mode: 'config' }),
      command({ command: 'show ntp status', mode: 'show' }),
    ])
    expect(grouped.show.map((c) => c.command)).toEqual(['show clock', 'show ntp status'])
    expect(grouped.config.map((c) => c.command)).toEqual(['ntp server 1.1.1.1'])
  })

  it('safeCommandsForFill 排除被拦截与模式不符的命令', () => {
    const commands = [
      command({ command: 'show clock', mode: 'show' }),
      command({ command: 'reload', mode: 'config', check: { blocked: true, warnings: [], blocked_reason: '重启设备' } }),
      command({ command: 'ntp server 1.1.1.1', mode: 'config' }),
    ]
    expect(safeCommandsForFill(commands, 'config')).toEqual(['ntp server 1.1.1.1'])
    expect(safeCommandsForFill(commands, 'show')).toEqual(['show clock'])
  })
})

describe('auditFindings 共用工具', () => {
  it('buildLineFindingsMap 聚合同一行的多条发现', () => {
    const map = buildLineFindingsMap([
      { level: '强烈建议', lines: [3, 4] },
      { level: '改进建议', lines: [4, 5] },
    ])
    expect(map.get(3)?.length).toBe(1)
    expect(map.get(4)?.length).toBe(2)
    expect(map.get(5)?.length).toBe(1)
  })

  it('生效中例外使用中性灰', () => {
    const c = findingColor({ level: '强烈建议', exempt: { status: 'active' } })
    expect(c.text).toBe('#94A3B8')
    expect(findingColor({ level: '强烈建议' }).text).toBe('#FBBF24')
  })
})

describe('parseApiError', () => {
  it('解析字符串 detail 与 error_code', () => {
    const e = { response: { status: 409, data: { detail: '配置已变化', error_code: 'config_changed' } } }
    expect(parseApiError(e)).toMatchObject({
      status: 409, message: '配置已变化', code: 'config_changed',
    })
  })

  it('解析对象 detail 与 fallback', () => {
    const fallback = { source: 'rule', suggested_commands: [] }
    const e = { response: { status: 503, data: { detail: { message: '无本地模型' }, error_code: 'local_llm_unavailable', fallback } } }
    expect(parseApiError(e)).toMatchObject({
      status: 503, message: '无本地模型', code: 'local_llm_unavailable', fallback,
    })
  })

  it('无响应时回退到 Error.message', () => {
    expect(parseApiError(new Error('Network Error')).message).toBe('Network Error')
  })
})
