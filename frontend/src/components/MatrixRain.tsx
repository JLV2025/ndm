import { useEffect, useRef } from 'react'

const MATRIX_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!@#$%^&*()_+-=[]{}|;:\',.<>?/`ABCDEFabcdef0123456789吕京网络妮二宝娟'
const FONT_SIZE = 12
const FADE_ALPHA = 0.025

const HEAD_COLOR = '#FFFFFF'
const BRIGHT_COLOR = '#00FF41'
const DIM_COLOR = '#00cc33'

export default function MatrixRain() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number>(0)
  const dropsRef = useRef<number[]>([])
  const resizeRef = useRef<ResizeObserver | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // 尊重系统「减少动态效果」偏好：只画一帧静态字符，不启动动画
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    let cols = 0
    let drops: number[] = []
    let running = false
    let frameCount = 0

    const resize = () => {
      const parent = canvas.parentElement
      if (!parent) return
      const w = parent.clientWidth
      const h = parent.clientHeight
      canvas.width = w
      canvas.height = h
      cols = Math.floor(w / FONT_SIZE)
      drops = Array.from({ length: cols }, () => Math.random() * -100)
      dropsRef.current = drops
    }

    const drawFrame = (advance: boolean) => {
      if (!ctx || !canvas) return

      frameCount++

      ctx.fillStyle = `rgba(2, 6, 23, ${FADE_ALPHA})`
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      ctx.font = `${FONT_SIZE}px "Fira Code", monospace`

      const advanceFrame = advance && frameCount % 2 === 0

      for (let i = 0; i < drops.length; i++) {
        const x = i * FONT_SIZE
        const y = drops[i] * FONT_SIZE

        const char = MATRIX_CHARS[Math.floor(Math.random() * MATRIX_CHARS.length)]

        if (drops[i] > 0 && drops[i] < 8) {
          ctx.fillStyle = BRIGHT_COLOR
        } else {
          ctx.fillStyle = DIM_COLOR
        }
        ctx.fillText(char, x, y)

        if (drops[i] > 0 && drops[i] < 3) {
          ctx.fillStyle = HEAD_COLOR
          ctx.fillText(char, x, y)
        }

        if (advanceFrame) {
          drops[i]++
        }

        if (y > canvas.height && Math.random() > 0.95) {
          drops[i] = 0
        }
      }
    }

    const tick = () => {
      if (!running) return
      drawFrame(true)
      rafRef.current = requestAnimationFrame(tick)
    }

    const start = () => {
      if (running || reducedMotion) return
      running = true
      rafRef.current = requestAnimationFrame(tick)
    }

    const stop = () => {
      running = false
      cancelAnimationFrame(rafRef.current)
    }

    // 页面隐藏时暂停动画，回到前台再继续，避免后台空转
    const handleVisibility = () => {
      if (document.hidden) stop()
      else start()
    }

    resize()
    if (canvas.parentElement) {
      resizeRef.current = new ResizeObserver(resize)
      resizeRef.current.observe(canvas.parentElement)
    }

    if (reducedMotion) {
      drawFrame(false)
    } else if (!document.hidden) {
      start()
    }
    document.addEventListener('visibilitychange', handleVisibility)

    return () => {
      stop()
      document.removeEventListener('visibilitychange', handleVisibility)
      resizeRef.current?.disconnect()
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        opacity: 0.3,
      }}
    />
  )
}
