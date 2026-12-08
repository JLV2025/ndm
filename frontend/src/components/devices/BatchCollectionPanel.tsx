import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Box, Paper, Typography, Chip, CircularProgress, Tooltip, useMediaQuery } from '@mui/material'
import type { BatchItemStatus, Device } from '../../types'
import { useI18n } from '../../i18n'

interface BatchCollectionPanelProps {
  running: boolean
  statuses: Record<string, BatchItemStatus>
  devices: Device[]
  /** 当前并发槽位数（1–5，页面下拉 3–5）；槽位随该值变化 */
  concurrency: number
}

interface Flight {
  id: number
  startX: number
  startY: number
  endX: number
  endY: number
  color: string
}

interface Burst {
  id: number
  x: number
  y: number
  color: string
}

const SLOT_W = 100
const SLOT_GAP = 12
const SLOT_RING = 65
const FLIGHT_MS = 1600
const FIREWORK_COLORS = ['#2DD26E', '#FDE047', '#38BDF8', '#F472B6', '#A78BFA', '#FB923C']

function isDone(status?: BatchItemStatus['status']): boolean {
  return status === 'success' || status === 'partial' || status === 'failed'
}

/** 单个并发槽位：纯展示，进度由后端 SSE 流实时写入 statuses。 */
function SlotRing({ name, ip, progress, step }: {
  name: string
  ip: string
  progress: number
  step: string
}) {
  const tooltip = `${name}${ip ? ` (${ip})` : ''}${step ? ` · ${step}` : ''}`

  return (
    <Box sx={{ textAlign: 'center', minWidth: SLOT_W }}>
      <Tooltip title={tooltip}>
        <Box sx={{ position: 'relative', display: 'inline-flex', width: SLOT_RING, height: SLOT_RING }}>
          {/* MUI determinate 在 0% 时没有可见轨道 —— 自己补一个轨道，保证 0% 槽位也可见 */}
          <Box sx={{
            position: 'absolute', inset: 0, borderRadius: '50%',
            border: '5px solid', borderColor: 'rgba(255,255,255,0.12)',
          }} />
          <CircularProgress
            variant="determinate"
            value={progress}
            size={SLOT_RING}
            thickness={6}
            aria-label={`${name} ${Math.round(progress)}%`}
            sx={{
              color: 'primary.main',
              '& .MuiCircularProgress-circle': { transition: 'stroke-dashoffset 0.4s ease' },
            }}
          />
          <Box sx={{
            position: 'absolute', inset: 0, display: 'flex',
            alignItems: 'center', justifyContent: 'center',
          }}>
            <Typography variant="caption" sx={{ fontWeight: 700 }}>
              {Math.round(progress)}%
            </Typography>
          </Box>
        </Box>
      </Tooltip>
      <Typography
        variant="caption"
        noWrap
        sx={{ display: 'block', maxWidth: SLOT_W, mx: 'auto', fontWeight: 600, fontSize: '0.65rem' }}
      >
        {name}
      </Typography>
    </Box>
  )
}

function EmptySlot({ label }: { label: string }) {
  return (
    <Box sx={{ textAlign: 'center', minWidth: SLOT_W, opacity: 0.6 }}>
      <Box sx={{
        width: SLOT_RING, height: SLOT_RING, borderRadius: '50%', border: '1px dashed',
        borderColor: 'divider', mx: 'auto', display: 'flex',
        alignItems: 'center', justifyContent: 'center',
      }}>
        <Typography variant="caption" color="text.secondary">—</Typography>
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
        {label}
      </Typography>
    </Box>
  )
}

/** 完成一台时：绿环从槽位弹跳/滚动到总环。 */
function FlyingRing({ flight }: { flight: Flight }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof el.animate !== 'function') return
    const dx = flight.endX - flight.startX
    const dy = flight.endY - flight.startY
    const anim = el.animate([
      {
        transform: 'translate(-50%, -50%) translate(0, 0) rotate(0deg) scale(1)',
        opacity: 0.95,
        offset: 0,
      },
      {
        transform: `translate(-50%, -50%) translate(${dx * 0.45}px, ${dy * 0.45 - 30}px) rotate(300deg) scale(1.1)`,
        opacity: 1,
        offset: 0.45,
      },
      {
        transform: `translate(-50%, -50%) translate(${dx * 0.75}px, ${dy * 0.75 - 8}px) rotate(540deg) scale(1)`,
        opacity: 1,
        offset: 0.7,
      },
      {
        transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) rotate(720deg) scale(0.35)`,
        opacity: 0,
        offset: 1,
      },
    ], { duration: FLIGHT_MS, easing: 'ease-in-out', fill: 'forwards' })
    return () => anim.cancel()
  }, [flight])

  return (
    <Box
      ref={ref}
      sx={{
        position: 'absolute',
        left: flight.startX,
        top: flight.startY,
        width: SLOT_RING,
        height: SLOT_RING,
        borderRadius: '50%',
        border: '6px solid',
        borderColor: flight.color,
        color: flight.color,
        boxShadow: '0 0 14px currentColor',
        pointerEvents: 'none',
        zIndex: 2,
      }}
    />
  )
}

/** 绿环到达总环后：彩色礼花 + 双层扩散环。 */
function Explosion({ burst }: { burst: Burst }) {
  const particles = Array.from({ length: 18 }, (_, i) => i)
  return (
    <Box
      sx={{
        position: 'absolute', left: burst.x, top: burst.y,
        width: 0, height: 0, pointerEvents: 'none', zIndex: 3,
      }}
    >
      {particles.map((i) => {
        const angle = (i / particles.length) * Math.PI * 2
        const distance = 58 + (i % 4) * 10
        const dx = Math.cos(angle) * distance
        const dy = Math.sin(angle) * distance
        const color = FIREWORK_COLORS[i % FIREWORK_COLORS.length]
        const size = 6 + (i % 3) * 2
        return (
          <Box
            key={i}
            style={{ '--dx': `${dx}px`, '--dy': `${dy}px` } as React.CSSProperties}
            sx={{
              position: 'absolute',
              width: size,
              height: size,
              borderRadius: '50%',
              bgcolor: color,
              animation: 'burst 0.65s ease-out forwards',
              '@keyframes burst': {
                '0%': { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
                '100%': {
                  transform: 'translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.2)',
                  opacity: 0,
                },
              },
            }}
          />
        )
      })}
      <Box sx={{
        position: 'absolute', width: 24, height: 24, borderRadius: '50%',
        border: '3px solid', borderColor: burst.color,
        animation: 'burstRing 0.7s ease-out forwards',
        '@keyframes burstRing': {
          '0%': { transform: 'translate(-50%, -50%) scale(0.3)', opacity: 0.9 },
          '100%': { transform: 'translate(-50%, -50%) scale(2.6)', opacity: 0 },
        },
      }} />
      <Box sx={{
        position: 'absolute', width: 24, height: 24, borderRadius: '50%',
        border: '3px solid', borderColor: '#FDE047',
        animation: 'burstRing2 0.95s ease-out 0.08s forwards',
        '@keyframes burstRing2': {
          '0%': { transform: 'translate(-50%, -50%) scale(0.3)', opacity: 0.9 },
          '100%': { transform: 'translate(-50%, -50%) scale(3.2)', opacity: 0 },
        },
      }} />
    </Box>
  )
}

const BatchCollectionPanel: React.FC<BatchCollectionPanelProps> = React.memo(
  ({ running, statuses, devices, concurrency }) => {
    const { t } = useI18n()
    const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
    const containerRef = useRef<HTMLDivElement>(null)
    const bigRingRef = useRef<HTMLDivElement>(null)
    const gridRef = useRef<HTMLDivElement>(null)

    const deviceMap = new Map<string, Device>()
    devices.forEach((d) => deviceMap.set(d.name, d))

    const successCount = Object.values(statuses).filter((s) => s.status === 'success').length
    const partialCount = Object.values(statuses).filter((s) => s.status === 'partial').length
    const failedCount = Object.values(statuses).filter((s) => s.status === 'failed').length
    const totalCount = Object.keys(statuses).length
    const doneCount = successCount + partialCount + failedCount

    // 活跃设备（按 statuses 插入顺序 —— 即队列选择顺序）
    const activeNames = Object.entries(statuses)
      .filter(([, s]) => s.status === 'pinging' || s.status === 'collecting')
      .map(([name]) => name)

    const doneEntries = Object.entries(statuses).filter(
      ([, s]) => s.status === 'success' || s.status === 'partial' || s.status === 'failed'
    )

    // 总进度 = 按所有设备的步骤数加权计算
    const overallPct = useMemo(() => {
      if (totalCount === 0) return 0
      let totalStepsDone = 0
      let totalStepsAll = 0
      for (const s of Object.values(statuses)) {
        const tc = s.totalCmds || 0
        const cd = s.cmdDone || 0
        if (isDone(s.status)) {
          totalStepsDone += tc || 8
          totalStepsAll += tc || 8
        } else if (s.status === 'pending') {
          totalStepsAll += tc || 8
        } else {
          totalStepsDone += cd
          totalStepsAll += tc || 8
        }
      }
      return totalStepsAll > 0 ? (totalStepsDone / totalStepsAll) * 100 : 0
    }, [statuses, totalCount])

    const [flight, setFlight] = useState<Flight | null>(null)
    const [burst, setBurst] = useState<Burst | null>(null)
    const [displayedPct, setDisplayedPct] = useState(0)
    const [displayedDone, setDisplayedDone] = useState(0)
    const pendingRef = useRef({ pct: overallPct, done: doneCount })
    pendingRef.current = { pct: overallPct, done: doneCount }
    const holdRef = useRef(false)
    const prevActiveRef = useRef<string[]>([])
    const activeKey = activeNames.join('|')

    // 完成一台 → 计算槽位/总环坐标，生成飞行动画
    useEffect(() => {
      const previous = prevActiveRef.current
      const current = new Set(activeNames)
      const finished = previous.filter(
        (name) => !current.has(name) && isDone(statuses[name]?.status),
      )
      if (finished.length > 0) {
        const name = finished[finished.length - 1]
        const status = statuses[name]?.status
        const color = status === 'success'
          ? 'success.main'
          : status === 'partial' ? 'warning.main' : 'error.main'
        const container = containerRef.current?.getBoundingClientRect()
        const grid = gridRef.current?.getBoundingClientRect()
        const big = bigRingRef.current?.getBoundingClientRect()
        if (!reduceMotion && container && grid && big) {
          const index = Math.max(0, previous.indexOf(name))
          holdRef.current = true
          setFlight({
            id: Date.now(),
            startX: grid.left - container.left + index * (SLOT_W + SLOT_GAP) + SLOT_W / 2,
            startY: grid.top - container.top + SLOT_RING / 2,
            endX: big.left - container.left + big.width / 2,
            endY: big.top - container.top + big.height / 2,
            color,
          })
        }
      }
      prevActiveRef.current = activeNames
      // activeNames 由 statuses 推导；activeKey 避免数组引用每次都变
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeKey, statuses, reduceMotion])

    useEffect(() => {
      if (!flight) return
      const timer = window.setTimeout(() => {
        setBurst({ id: flight.id, x: flight.endX, y: flight.endY, color: flight.color })
        setFlight(null)
      }, FLIGHT_MS)
      return () => window.clearTimeout(timer)
    }, [flight])

    useEffect(() => {
      if (!burst) return
      const timer = window.setTimeout(() => {
        setBurst(null)
        holdRef.current = false
      }, 1100)
      return () => window.clearTimeout(timer)
    }, [burst])

    // 大环在飞行动画/爆炸期间“憋住”，爆炸结束后再跳到最新总进度
    useEffect(() => {
      if (holdRef.current || flight || burst) return
      setDisplayedPct(pendingRef.current.pct)
      setDisplayedDone(pendingRef.current.done)
    }, [flight, burst, overallPct, doneCount])

    const slotCount = Math.max(1, Math.min(5, concurrency || 1))
    const slots = Array.from({ length: slotCount }, (_, i) => {
      const name = activeNames[i]
      if (!name) return <EmptySlot key={`empty-${i}`} label={t('collect.slotIdle')} />
      const dev = deviceMap.get(name)
      const s = statuses[name]
      return (
        <SlotRing
          key={name}
          name={name}
          ip={dev?.ip || ''}
          progress={s?.progress ?? 0}
          step={s?.step || ''}
        />
      )
    })

    return (
      <>
        {running && totalCount > 0 && (
          <Paper ref={containerRef} sx={{ p: 2, mb: 3, position: 'relative' }}>
            <Typography variant="subtitle2" sx={{ mb: 1.5, fontWeight: 600 }}>
              {t('collect.title')} · {t('collect.inProgressCount').replace('{count}', String(activeNames.length))}
            </Typography>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Box
                ref={bigRingRef}
                sx={{
                  position: 'relative', display: 'inline-flex', flexShrink: 0,
                  filter: flight || burst
                    ? 'drop-shadow(0 0 12px rgba(45,212,110,0.65))'
                    : 'none',
                  transition: 'filter 0.3s ease',
                }}
                aria-label={`${t('collect.totalProgress')} ${Math.round(displayedPct)}% (${displayedDone}/${totalCount})`}
              >
                <CircularProgress
                  variant="determinate"
                  value={displayedPct}
                  size={132}
                  thickness={7}
                  sx={{
                    color: 'success.main',
                    '& .MuiCircularProgress-circle': { transition: 'stroke-dashoffset 0.5s ease' },
                  }}
                />
                <Box sx={{
                  position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                }}>
                  <Typography variant="h5" sx={{ fontWeight: 700, lineHeight: 1 }}>
                    {Math.round(displayedPct)}%
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {displayedDone}/{totalCount}
                  </Typography>
                </Box>
              </Box>

              {/* 留白给飞行的绿环通过；不画虚线/箭头 */}
              <Box sx={{ flex: 1, minWidth: 24 }} />

              <Box
                ref={gridRef}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${slotCount}, ${SLOT_W}px)`,
                  gap: `${SLOT_GAP}px`,
                  flexShrink: 0,
                }}
              >
                {slots}
              </Box>
            </Box>

            <Box sx={{ display: 'flex', gap: 1.5, mt: 1.5, flexWrap: 'wrap' }}>
              <Typography variant="caption" sx={{ color: 'success.main' }}>
                {t('collect.success')} {successCount}
              </Typography>
              <Typography variant="caption" sx={{ color: 'warning.main' }}>
                {t('collect.partial')} {partialCount}
              </Typography>
              <Typography variant="caption" sx={{ color: 'error.main' }}>
                {t('collect.failed')} {failedCount}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('collect.waiting')} {Math.max(0, totalCount - doneCount)}
              </Typography>
            </Box>

            {flight && <FlyingRing flight={flight} />}
            {burst && <Explosion burst={burst} />}
          </Paper>
        )}

        {!running && totalCount > 0 && (
          <Paper sx={{ p: 2, mb: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 600 }}>
              {t('devices.batchResult')} ({successCount}/{totalCount})
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {doneEntries.map(([name, s]) => (
                <Chip
                  key={name}
                  label={`${name}: ${
                    s.status === 'success'
                      ? t('collect.success')
                      : s.status === 'partial'
                        ? `${t('collect.partial')}${s.error ? ` (${s.error})` : ''}`
                        : s.error || t('collect.failed')
                  }`}
                  size="small"
                  sx={{
                    bgcolor:
                      s.status === 'success'
                        ? 'rgba(45,212,110,0.1)'
                        : s.status === 'partial'
                          ? 'rgba(245,158,11,0.1)'
                          : 'rgba(239,68,68,0.1)',
                    color:
                      s.status === 'success'
                        ? 'success.main'
                        : s.status === 'partial'
                          ? 'warning.main'
                          : 'error.main',
                    fontSize: '0.7rem',
                  }}
                />
              ))}
            </Box>
          </Paper>
        )}
      </>
    )
  }
)

export default BatchCollectionPanel
