import { describe, expect, it, vi, beforeEach } from 'vitest'
import { useState, type ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nProvider } from '../i18n'
import SessionBar from '../components/workbench/SessionBar'
import CommandConsole from '../components/workbench/CommandConsole'
import RemediationCard from '../components/workbench/RemediationCard'
import FindingPanel from '../components/workbench/FindingPanel'
import type {
  WorkbenchFinding, WorkbenchSession, WorkbenchSuggestion,
} from '../types'

vi.mock('../services/api', () => ({
  deviceApi: { list: vi.fn(() => Promise.resolve({ data: [] })) },
  workbenchApi: {
    login: vi.fn(),
    config: vi.fn(),
    check: vi.fn(),
    execute: vi.fn(),
    heartbeat: vi.fn(),
    close: vi.fn(),
    status: vi.fn(),
    remediation: vi.fn(),
    commandCheck: vi.fn(),
  },
}))

vi.mock('../services/auth', () => ({
  sessionManager: {
    getSession: () => ({ username: 'admin', password: 'pw', deviceIp: '', expiresAt: Date.now() + 3600000 }),
  },
}))

import { workbenchApi } from '../services/api'

const SESSION: WorkbenchSession = {
  session_id: 's1', device: 'SW1', device_ip: '10.0.0.1',
  device_type: 'cisco_ios', device_platform: 'cisco_ios_xe', location: 'SHA',
  username: 'admin', privileged: true, enable_error: '',
  idle_timeout_seconds: 600, max_lifetime_seconds: 3600,
  idle_expires_in_seconds: 600, hard_expires_in_seconds: 3600,
  created_at: '2026-12-08T10:00:00', last_active_at: '2026-12-08T10:00:00',
  command_count: 0, config_dirty: false, has_analysis: false,
}

function renderWithI18n(node: ReactNode) {
  localStorage.setItem('ndm-lang', 'zh')
  return render(<I18nProvider>{node}</I18nProvider>)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SessionBar', () => {
  it('登录表单预填会话账号并回调', () => {
    const onLogin = vi.fn()
    renderWithI18n(
      <SessionBar devices={[]} deviceName="SW1" onDeviceChange={() => {}}
        session={null} idleRemaining={0} hardRemaining={0}
        loginLoading={false} loginError="" onLogin={onLogin}
        onHeartbeat={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '登录并连接' }))
    expect(onLogin).toHaveBeenCalledWith({
      username: 'admin', password: 'pw', enable_password: undefined,
    })
  })

  it('device_busy 时提供强制接管', () => {
    const onLogin = vi.fn()
    renderWithI18n(
      <SessionBar devices={[]} deviceName="SW1" onDeviceChange={() => {}}
        session={null} idleRemaining={0} hardRemaining={0}
        loginLoading={false} loginError="设备已有活动会话"
        loginErrorCode="device_busy" onLogin={onLogin}
        onHeartbeat={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '强制接管旧会话' }))
    expect(onLogin).toHaveBeenCalledWith(expect.objectContaining({
      username: 'admin', password: 'pw', force: true,
    }))
  })

  it('登录后展示设备与 TTL', () => {
    renderWithI18n(
      <SessionBar devices={[]} deviceName="SW1" onDeviceChange={() => {}}
        session={SESSION} idleRemaining={590} hardRemaining={3500}
        loginLoading={false} loginError="" onLogin={() => {}}
        onHeartbeat={() => {}} onClose={() => {}} />)
    expect(screen.getByText('SW1')).toBeInTheDocument()
    expect(screen.getByText(/09:50/)).toBeInTheDocument()
    expect(screen.getByText('特权模式')).toBeInTheDocument()
  })
})

describe('CommandConsole', () => {
  it('预检发现拦截时禁用执行', async () => {
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['reload'],
      blocked: [{ cmd: 'reload', reason: '重启设备' }],
      warnings: [],
      mode_errors: [],
    })
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    fireEvent.change(screen.getByPlaceholderText('输入命令，一行一条…'),
      { target: { value: 'reload' } })
    fireEvent.click(screen.getByRole('button', { name: '预检' }))
    await waitFor(() => expect(screen.getByText(/重启设备/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '执行' })).toBeDisabled()
  })

  it('查询模式预检通过后执行', async () => {
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['show clock'], blocked: [], warnings: [], mode_errors: [],
    })
    vi.mocked(workbenchApi.execute).mockResolvedValue({
      status: 'success', output: '12:00', error: '', error_code: '',
      mode: 'show', commands: ['show clock'], blocked: [], warnings: [],
      config_changed: false, saved: false, save_error: '',
      output_truncated: false, session_alive: true, duration_ms: 10,
      session: SESSION,
    })
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    fireEvent.change(screen.getByPlaceholderText('输入命令，一行一条…'),
      { target: { value: 'show clock' } })
    fireEvent.click(screen.getByRole('button', { name: '预检' }))
    await waitFor(() => expect(
      screen.getByRole('button', { name: '执行' })).not.toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: '执行' }))
    await waitFor(() => expect(workbenchApi.execute).toHaveBeenCalledWith(
      's1', { text: 'show clock', mode: 'show', save: false }))
  })

  it('配置模式必须二次确认后才执行', async () => {
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['ntp server 1.1.1.1'], blocked: [], warnings: [], mode_errors: [],
    })
    vi.mocked(workbenchApi.execute).mockResolvedValue({
      status: 'success', output: 'ok', error: '', error_code: '',
      mode: 'config', commands: ['ntp server 1.1.1.1'], blocked: [], warnings: [],
      config_changed: true, saved: false, save_error: '',
      output_truncated: false, session_alive: true, duration_ms: 10,
      session: SESSION,
    })
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '配置' }))
    fireEvent.change(screen.getByPlaceholderText('输入命令，一行一条…'),
      { target: { value: 'ntp server 1.1.1.1' } })
    fireEvent.click(screen.getByRole('button', { name: '预检' }))
    await waitFor(() => expect(
      screen.getByRole('button', { name: '执行' })).not.toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: '执行' }))
    expect(workbenchApi.execute).not.toHaveBeenCalled()      // 先弹确认
    fireEvent.click(screen.getByRole('button', { name: '确认' }))
    await waitFor(() => expect(workbenchApi.execute).toHaveBeenCalledWith(
      's1', { text: 'ntp server 1.1.1.1', mode: 'config', save: false }))
  })

  it('执行中确认按钮不可重复点击', async () => {
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['ntp server 1.1.1.1'], blocked: [], warnings: [], mode_errors: [],
    })
    let resolveExec: (value: any) => void = () => {}
    vi.mocked(workbenchApi.execute).mockReturnValue(
      new Promise((resolve) => { resolveExec = resolve }) as any)

    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: '配置' }))
    fireEvent.change(screen.getByPlaceholderText('输入命令，一行一条…'),
      { target: { value: 'ntp server 1.1.1.1' } })
    fireEvent.click(screen.getByRole('button', { name: '预检' }))
    await waitFor(() => expect(
      screen.getByRole('button', { name: '执行' })).not.toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: '执行' }))
    fireEvent.click(screen.getByRole('button', { name: '确认' }))
    await waitFor(() => expect(workbenchApi.execute).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: '确认' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(workbenchApi.execute).toHaveBeenCalledTimes(1)

    resolveExec({
      status: 'success', output: 'ok', error: '', error_code: '',
      mode: 'config', commands: ['ntp server 1.1.1.1'], blocked: [], warnings: [],
      config_changed: true, saved: false, save_error: '',
      output_truncated: false, session_alive: true, duration_ms: 10,
      session: SESSION,
    })
    await waitFor(() => expect(
      screen.getByRole('button', { name: '执行' })).not.toBeDisabled())
  })

  it('AI 检查命令与输出，展示问题并支持填入（不执行）', async () => {
    vi.mocked(workbenchApi.commandCheck).mockResolvedValue({
      source: 'ai', provider: 'local(test)', platform: 'cisco', mode: 'config',
      summary: '命令在该平台不合法',
      problems: [{ command: 'ip tacacs source-interface Vlan 1',
                   problem: '该平台不支持此命令', severity: 'error' }],
      suggested_commands: [{
        command: 'ip tacacs source-interface Vlan 1',
        explanation: '改用该平台支持的写法', risk: 'medium', mode: 'config',
        check: { blocked: false, warnings: [], blocked_reason: '' },
      }],
      confidence: 'high', caveats: [], generated_at: 'x', duration_ms: 10,
    })
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['ip tacacs source-interface Vlan 1'],
      blocked: [], warnings: [], mode_errors: [],
    })
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    fireEvent.change(screen.getByPlaceholderText('输入命令，一行一条…'),
      { target: { value: 'ip tacacs source-interface Vlan 1' } })
    fireEvent.click(screen.getByRole('button', { name: 'AI 检查命令与输出' }))
    await waitFor(() => expect(workbenchApi.commandCheck).toHaveBeenCalledWith(
      's1', expect.objectContaining({ commands_text: 'ip tacacs source-interface Vlan 1' })))
    expect(screen.getByText('该平台不支持此命令')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '填入配置' }))
    expect(screen.getByPlaceholderText('输入命令，一行一条…'))
      .toHaveValue('ip tacacs source-interface Vlan 1')
    expect(workbenchApi.execute).not.toHaveBeenCalled()
  })

  it('清空按钮同时清空输入与输出', () => {
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged fillRequest={null}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    const input = screen.getByPlaceholderText('输入命令，一行一条…')
    fireEvent.change(input, { target: { value: 'show clock' } })
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(input).toHaveValue('')
  })

  it('AI 填入触发预检但不执行', async () => {
    vi.mocked(workbenchApi.check).mockResolvedValue({
      commands: ['show clock'], blocked: [], warnings: [], mode_errors: [],
    })
    renderWithI18n(
      <CommandConsole sessionId="s1" privileged
        fillRequest={{ id: 7, text: 'show clock', mode: 'show' }}
        onConfigChanged={() => {}} onSessionDead={() => {}} />)
    await waitFor(() => expect(workbenchApi.check).toHaveBeenCalledWith('show clock', 'show'))
    expect(workbenchApi.execute).not.toHaveBeenCalled()
  })
})

const SUGGESTION: WorkbenchSuggestion = {
  source: 'ai', provider: 'Strata(test)', platform: 'cisco', summary: '配置 NTP 服务器',
  evidence_lines: [13], confidence: 'high', caveats: [],
  suggested_commands: [
    {
      command: 'ntp server 1.1.1.1', explanation: '指定 NTP 服务器', risk: 'low',
      mode: 'config', check: { blocked: false, warnings: [], blocked_reason: '' },
    },
    {
      command: 'reload', explanation: '重启设备', risk: 'high',
      mode: 'config', check: { blocked: true, warnings: [], blocked_reason: '重启设备' },
    },
  ],
}

function makeFinding(key: string, ruleId: string, title: string, level: string): WorkbenchFinding {
  return {
    key, rule_id: ruleId, title, level, source: '公司总部', severity: 'should',
    controls: [], platform: '全部', evidence: [], lines: [1], locatable: true,
    current: '', fix: '', why: '', note: '',
  }
}

function FindingHost({ findings }: { findings: WorkbenchFinding[] }) {
  const [key, setKey] = useState<string | null>(null)
  return (
    <FindingPanel findings={findings} selectedKey={key}
      onSelect={setKey} onLocate={() => {}} />
  )
}

describe('FindingPanel 分页卡片', () => {
  it('一页一条，点击标签切换；上/下一条可用', () => {
    const findings = [
      makeFinding('r1#0', 'r1', '问题一', '强烈建议'),
      makeFinding('r2#0', 'r2', '问题二', '改进建议'),
    ]
    renderWithI18n(<FindingHost findings={findings} />)
    expect(screen.getAllByText('问题一').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('1 / 2')).toBeInTheDocument()

    fireEvent.click(screen.getByText('问题二'))
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(screen.getAllByText('问题二').length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('button', { name: '上一条' }))
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
  })
})

describe('RemediationCard', () => {
  it('展示平台、命令与简洁说明，填入只回调不执行', () => {
    const onFill = vi.fn()
    renderWithI18n(
      <RemediationCard state={{ suggestion: SUGGESTION }}
        platform="cisco" onAnalyze={() => {}} onFill={onFill} onLocate={() => {}} />)
    expect(screen.getAllByText('Cisco IOS / IOS-XE').length).toBe(2)   // 每条命令都带平台徽标
    expect(screen.getByText('指定 NTP 服务器')).toBeInTheDocument()
    expect(screen.getByText('ntp server 1.1.1.1')).toBeInTheDocument()
    const fills = screen.getAllByRole('button', { name: '填入配置' })
    expect(fills[1]).toBeDisabled()                 // reload 被拦截
    fireEvent.click(fills[0])
    expect(onFill).toHaveBeenCalledWith('ntp server 1.1.1.1', 'config')
    expect(workbenchApi.execute).not.toHaveBeenCalled()
  })

  it('规则 fallback 明确标注未调用 AI', () => {
    renderWithI18n(
      <RemediationCard
        state={{ fallback: { ...SUGGESTION, source: 'rule', summary: '规则模板' } }}
        onAnalyze={() => {}} onFill={() => {}} onLocate={() => {}} />)
    expect(screen.getByText('以下为规则模板（未调用 AI）')).toBeInTheDocument()
    expect(screen.getByText('规则模板')).toBeInTheDocument()
  })

  it('未分析时提供 AI 分析入口', () => {
    const onAnalyze = vi.fn()
    renderWithI18n(
      <RemediationCard onAnalyze={onAnalyze}
        onFill={() => {}} onLocate={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'AI 分析' }))
    expect(onAnalyze).toHaveBeenCalled()
  })
})
