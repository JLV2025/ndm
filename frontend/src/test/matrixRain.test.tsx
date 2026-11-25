import { render, fireEvent } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import MatrixRain from '../components/MatrixRain'

const ctxStub = {
  fillStyle: '',
  font: '',
  fillRect: vi.fn(),
  fillText: vi.fn(),
}

function mockMatchMedia(reducedMotion: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reducedMotion && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

describe('MatrixRain', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctxStub as unknown as CanvasRenderingContext2D)
    ctxStub.fillRect.mockClear()
    ctxStub.fillText.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
  })

  it('尊重 prefers-reduced-motion：只画静态一帧，不启动动画', () => {
    mockMatchMedia(true)
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    render(<MatrixRain />)

    expect(raf).not.toHaveBeenCalled()
    expect(ctxStub.fillRect).toHaveBeenCalled()
  })

  it('正常模式下动画运行，页面隐藏时暂停、恢复时继续', () => {
    mockMatchMedia(false)
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(42)
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    render(<MatrixRain />)

    expect(raf).toHaveBeenCalled()

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    fireEvent(document, new Event('visibilitychange'))
    expect(cancel).toHaveBeenCalledWith(42)

    const callsAfterHide = raf.mock.calls.length
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    fireEvent(document, new Event('visibilitychange'))
    expect(raf.mock.calls.length).toBeGreaterThan(callsAfterHide)
  })

  it('装饰画布对辅助技术隐藏且降低不透明度', () => {
    mockMatchMedia(false)
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
    const { container } = render(<MatrixRain />)
    const canvas = container.querySelector('canvas')

    expect(canvas).toHaveAttribute('aria-hidden', 'true')
    expect(canvas?.style.opacity).toBe('0.3')
  })
})
