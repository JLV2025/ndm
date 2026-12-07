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

describe('collectorApi.updateSettings', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('PUT /api/collect/settings 持久化 max_parallel', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ max_parallel: 4 }),
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    const result = await collectorApi.updateSettings(4)

    expect(result.max_parallel).toBe(4)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/collect/settings')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body as string)).toEqual({ max_parallel: 4 })
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' })
  })

  it('保存失败时抛出后端 detail', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ detail: '并发必须在 1–8 之间' }),
    } as Response)
    vi.stubGlobal('fetch', fetchMock)

    await expect(collectorApi.updateSettings(9)).rejects.toThrow('并发必须在 1–8 之间')
  })
})
