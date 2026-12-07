import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { I18nProvider } from '../i18n'
import BatchCollectionPanel from '../components/devices/BatchCollectionPanel'
import type { BatchItemStatus, Device } from '../types'

const devices = ['SW1', 'SW2', 'SW3', 'SW4'].map((name, i) => ({
  name,
  ip: `10.0.0.${i + 1}`,
  type: 'cisco_ios',
  platform: 'cisco_ios',
  location: 'HQ',
  model: '',
  serial_number: '',
  last_synced: '',
} as unknown as Device))

const statuses: Record<string, BatchItemStatus> = {
  SW1: { status: 'collecting', progress: 50, cmdDone: 4, totalCmds: 8, step: 'collecting' },
  SW2: { status: 'pinging', progress: 0, cmdDone: 0, totalCmds: 8, step: 'ping' },
  SW3: { status: 'success', progress: 100, cmdDone: 8, totalCmds: 8, step: 'complete' },
  SW4: { status: 'pending' },
}

describe('BatchCollectionPanel 数据流布局', () => {
  it('显示大环总进度、活跃槽位与待分配槽位', () => {
    localStorage.setItem('ndm-lang', 'zh')

    render(
      <I18nProvider>
        <BatchCollectionPanel
          running
          statuses={statuses}
          devices={devices}
          concurrency={3}
        />
      </I18nProvider>,
    )

    expect(screen.getByText('38%')).toBeInTheDocument()
    expect(screen.getByText('1/4')).toBeInTheDocument()
    expect(screen.getByText('SW1')).toBeInTheDocument()
    expect(screen.getByText('SW2')).toBeInTheDocument()
    expect(screen.getByText('待分配')).toBeInTheDocument()
    expect(screen.getByText(/成功 1/)).toBeInTheDocument()
  })
})
