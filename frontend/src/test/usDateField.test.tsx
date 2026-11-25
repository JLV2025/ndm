import { render, screen, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { I18nProvider } from '../i18n'
import UsDateField from '../components/UsDateField'

const onChange = vi.fn()

function renderField(value = '') {
  return render(
    <I18nProvider>
      <UsDateField label="起始日期" value={value} onChange={onChange} />
    </I18nProvider>,
  )
}

describe('UsDateField', () => {
  beforeEach(() => {
    onChange.mockClear()
    localStorage.setItem('ndm-lang', 'zh')
  })

  it('显示 mm/dd/yyyy 占位符，并把有效输入转成 ISO 回传', () => {
    renderField()
    const input = screen.getByLabelText(/起始日期/)

    expect(input).toHaveAttribute('placeholder', 'mm/dd/yyyy')

    fireEvent.change(input, { target: { value: '12/01/2026' } })
    expect(onChange).toHaveBeenCalledWith('2026-12-01')
  })

  it('非法日期显示错误，不向上游写值', () => {
    renderField()
    const input = screen.getByLabelText(/起始日期/)

    fireEvent.change(input, { target: { value: '02/30/2026' } })
    fireEvent.blur(input)

    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText('请输入有效日期（mm/dd/yyyy）')).toBeInTheDocument()
  })

  it('外部 ISO 值回显为 mm/dd/yyyy', () => {
    renderField('2026-12-01')
    expect(screen.getByLabelText(/起始日期/)).toHaveValue('12/01/2026')
  })
})
