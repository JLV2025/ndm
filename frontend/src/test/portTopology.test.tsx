import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '../i18n'

// ReactFlow 在 jsdom 下依赖 ResizeObserver 等浏览器 API，这里只关心画布组件本身能否渲染
vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Background: () => null,
  Handle: () => null,
  EdgeLabelRenderer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  MarkerType: { ArrowClosed: 'arrowclosed' },
  BaseEdge: () => null,
}))

vi.mock('html-to-image', () => ({ toPng: vi.fn().mockResolvedValue('data:image/png;base64,') }))

import PortTopologyCanvas from '../components/topology/PortTopologyCanvas'

describe('端口连接图画布', () => {
  it('渲染缩放控件不崩溃（回归：t is not defined）', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <PortTopologyCanvas
          deviceName="KR3D1SWI01"
          neighbors={[
            {
              interface: '1/1/1',
              description: 'KR3D1SDW01-LAN1',
              device_name: 'KR3D1SDW01',
              device_type: 'sdwan',
              is_endpoint: false,
            },
          ]}
          stackMembers={[]}
          memberNeighbors={{}}
          deviceNotes=""
          deviceModel="C9300-48P"
          deviceIp="10.167.255.2"
          memberModels={{}}
        />
      </I18nProvider>,
    )
    expect(html).toContain('aria-label="放大"')
    expect(html).toContain('aria-label="缩小"')
    expect(html).toContain('aria-label="适应画布"')
  })
})
