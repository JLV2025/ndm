import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import Login from '../pages/Login'
import { I18nProvider } from '../i18n'
import { sessionManager } from '../services/auth'

vi.mock('../services/auth', () => ({
  sessionManager: {
    setCredentials: vi.fn(),
    getSession: vi.fn().mockReturnValue(null),
  },
}))

function renderLogin() {
  return render(
    <I18nProvider>
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    </I18nProvider>,
  )
}

describe('Login Page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 默认中文；Login 挂载时会请求 /health 与 /api/version
    localStorage.setItem('ndm-lang', 'zh')
    vi.mocked(globalThis.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ version: '2.11.24' }),
    } as Response)
  })

  it('渲染登录表单（用户名 / 密码）', () => {
    renderLogin()

    expect(screen.getByLabelText(/^用户名/)).toBeInTheDocument()
    expect(screen.getByLabelText(/^密码/)).toBeInTheDocument()
  })

  it('密码可见性切换：显示密码 ↔ 隐藏密码', () => {
    renderLogin()

    fireEvent.click(screen.getByLabelText('显示密码'))
    expect(screen.getByLabelText('隐藏密码')).toBeInTheDocument()
    expect(screen.getByLabelText(/^密码/)).toHaveAttribute('type', 'text')

    fireEvent.click(screen.getByLabelText('隐藏密码'))
    expect(screen.getByLabelText('显示密码')).toBeInTheDocument()
    expect(screen.getByLabelText(/^密码/)).toHaveAttribute('type', 'password')
  })

  it('提交后保存凭据并跳转', async () => {
    renderLogin()

    fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: 'testuser' } })
    fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: 'testpass' } })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() => {
      expect(sessionManager.setCredentials).toHaveBeenCalledWith('testuser', 'testpass')
    })
  })
})
