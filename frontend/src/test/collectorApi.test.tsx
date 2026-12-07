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

describe('collectorApi.collectStream', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('读取进度事件并返回最终结果', async () => {
    const encoder = new TextEncoder()
    const chunks = [
      encoder.encode('data: {"progress":{"step":"collecting","progress":50,"cmd_done":4,"total_cmds":8}}\n\n'),
      encoder.encode('data: {"success":true,"result":{"name":"SW1","ip":"10.0.0.1","status":"success"}}\n\n'),
    ]
    let index = 0
    const reader = {
      read: vi.fn().mockImplementation(async () => (
        index < chunks.length
          ? { done: false, value: chunks[index++] }
          : { done: true, value: undefined }
      )),
    }
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      body: { getReader: () => reader },
    } as unknown as Response)
    vi.stubGlobal('fetch', fetchMock)
    const onProgress = vi.fn()

    const data = await collectorApi.collectStream('SW1', 'u', 'p', { onProgress })

    expect(onProgress).toHaveBeenCalledWith({
      step: 'collecting', progress: 50, cmd_done: 4, total_cmds: 8,
    })
    expect(data.success).toBe(true)
    expect(data.result.status).toBe('success')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/collect/SW1/stream')
    expect(init.method).toBe('POST')
    expect((init.body as FormData).get('username')).toBe('u')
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
