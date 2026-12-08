import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nProvider } from '../i18n'
import SessionBar from '../components/workbench/SessionBar'
import CommandConsole from '../components/workbench/CommandConsole'
import type { WorkbenchSession } from '../types'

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
