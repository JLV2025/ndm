import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { I18nProvider } from '../i18n'
import ViewportNotice from '../components/ViewportNotice'

function setWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
}

function renderNotice() {
  return render(
    <I18nProvider>
      <ViewportNotice />
    </I18nProvider>,
  )
}

describe('ViewportNotice', () => {
  beforeEach(() => {
    localStorage.setItem('ndm-lang', 'zh')
    sessionStorage.clear()
    setWidth(1400)
  })

  afterEach(() => setWidth(1920))

  it('窗口窄于 1600px 时显示非阻断提示', () => {
    renderNotice()
    expect(screen.getByRole('alert')).toHaveTextContent('1600')
  })

  it('关闭后不再显示，并记住本次会话', () => {
    renderNotice()

    fireEvent.click(screen.getByLabelText('关闭'))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(sessionStorage.getItem('ndm_viewport_notice_dismissed')).toBe('1')
  })

  it('宽屏时不显示', () => {
    setWidth(1920)
    renderNotice()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('窗口从窄变宽时提示消失', () => {
    renderNotice()
    expect(screen.getByRole('alert')).toBeInTheDocument()

    setWidth(1920)
    fireEvent(window, new Event('resize'))

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
