import { afterEach, describe, expect, it, vi } from 'vitest'
import { collectorApi } from '../services/api'

function okResponse() {
  return { json: async () => ({ success: true, result: { status: 'success' } }) } as Response
}

describe('collectorApi.collect', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('skipPing=true 时发送 skip_ping 表单字段', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)

    await collectorApi.collect('SW1', 'u', 'p', { skipPing: true })

    const init = fetchMock.mock.calls[0][1] as RequestInit
    const body = init.body as FormData
    expect(body.get('skip_ping')).toBe('true')
  })

  it('默认不发送 skip_ping，保持单设备采集的后端 Ping 预检', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse())
    vi.stubGlobal('fetch', fetchMock)

    await collectorApi.collect('SW1', 'u', 'p')

    const init = fetchMock.mock.calls[0][1] as RequestInit
    const body = init.body as FormData
    expect(body.get('skip_ping')).toBeNull()
  })
})

describe('collectorApi.getSettings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('读取 /api/collect/settings 的 max_parallel', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ max_parallel: 6 }),
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    const settings = await collectorApi.getSettings()

    expect(settings.max_parallel).toBe(6)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/collect/settings')
  })
})
