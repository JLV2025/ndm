import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n'
import DeviceTable from '../components/devices/DeviceTable'
import type { Device } from '../types'

const device = {
  name: 'SW1',
  ip: '10.0.0.1',
  type: 'cisco_ios',
  platform: 'cisco_ios',
  location: 'HQ',
  model: 'C9300',
  serial_number: '',
  last_synced: '',
} as unknown as Device

function renderTable(onChange = vi.fn()) {
  return render(
    <I18nProvider>
      <DeviceTable
        devices={[device]}
        sortField="name"
        sortDir="asc"
        sortStyle={() => ({})}
        selectedDevices={new Set(['SW1'])}
        batchStatus={{}}
        collecting={false}
        allSelected={false}
        someSelected={false}
        totalCount={1}
        batchRunning={false}
        batchConcurrency={6}
        batchConcurrencySaving={false}
        onBatchConcurrencyChange={onChange}
        onSelectAll={vi.fn()}
        onSelectOne={vi.fn()}
        onSort={vi.fn()}
        onCollect={vi.fn()}
        onDelete={vi.fn()}
        onBatchCollect={vi.fn()}
      />
    </I18nProvider>,
  )
}

describe('DeviceTable 并发选择', () => {
  beforeEach(() => {
    localStorage.setItem('ndm-lang', 'zh')
  })

  it('选择 4 并发时回传 4', () => {
    const onChange = vi.fn()
    renderTable(onChange)

    fireEvent.mouseDown(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: '4' }))

    expect(onChange).toHaveBeenCalledWith(4)
  })
})
