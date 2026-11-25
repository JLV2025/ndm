import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { I18nProvider } from '../i18n'

// Recharts 依赖浏览器尺寸测量；这里只验证可访问性结构
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Line: () => null,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Legend: () => null,
  Tooltip: () => null,
}))

import ConfigHistoryDialog from '../components/dashboard/ConfigHistoryDialog'

describe('ConfigHistoryDialog 可访问性', () => {
  beforeEach(() => localStorage.setItem('ndm-lang', 'zh'))

  it('趋势图以 role=img + aria-label 提供文字摘要，热力图单元格保持可读', () => {
    render(
      <I18nProvider>
        <ConfigHistoryDialog
          open
          onClose={() => {}}
          trendData={[
            { week: '2026-48', D1: 10 },
            { week: '2026-49', D1: 12 },
          ]}
          trendDevices={['D1']}
          heatmap={{
            devices: ['D1'],
            columns: ['W49'],
            fromWeeks: ['W48'],
            grid: [[{ delta: 2, prev: 10, next: 12 }]],
          }}
          lineColors={['#3B82F6']}
          colorFor={() => '#123456'}
        />
      </I18nProvider>,
    )

    expect(screen.getByRole('img', { name: '配置变更趋势图：1 台设备，2 周' })).toBeInTheDocument()
    // 列头显示结束周，完整区间放进 aria-label
    expect(screen.getByText('W49')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'D1 在 W49（相对 W48）：+2 行' })).toBeInTheDocument()
  })
})
