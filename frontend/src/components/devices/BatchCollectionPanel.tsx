import React, { useState, useEffect, useRef, useMemo } from 'react'
import { Box, Paper, Typography, Chip, CircularProgress, Tooltip, useMediaQuery } from '@mui/material'
import type { BatchItemStatus, Device } from '../../types'
import { useI18n } from '../../i18n'

interface BatchCollectionPanelProps {
  running: boolean
  statuses: Record<string, BatchItemStatus>
  devices: Device[]
  /** 当前并发槽位数（1–8，页面下拉 3–6）；槽位随该值变化 */
  concurrency: number
  /** 由父组件更新设备的实时进度（0-100）+ 步骤信息 */
  onDeviceProgress?: (name: string, pct: number, cmdDone: number, totalCmds: number) => void
}

function isDone(status?: BatchItemStatus['status']): boolean {
  return status === 'success' || status === 'partial' || status === 'failed'
}

/** 单个并发槽位：轮询设备进度，用小环显示。 */
function SlotRing({ name, ip, polling, onProgress }: {
  name: string
  ip: string
  polling: boolean
  onProgress?: (pct: number, cmdDone: number, totalCmds: number) => void
}) {
  const [step, setStep] = useState('')
  const [progressPct, setProgressPct] = useState(0)
  const completedRef = useRef(false)
  const onProgressRef = useRef(onProgress)
  onProgressRef.current = onProgress

  useEffect(() => {
    if (!polling) return

    completedRef.current = false
    const poll = async () => {
      if (completedRef.current) return
      try {
        const res = await fetch(`/api/collect/progress/${name}`)
        const data = await res.json()
        const s: string = data.step || ''
        const pct: number = data.progress ?? 0
        const cd: number = data.cmd_done ?? 0
        const tc: number = data.total_cmds ?? 0

        if (s === 'complete' || s === 'failed') {
          completedRef.current = true
          setProgressPct(100)
          onProgressRef.current?.(100, s === 'complete' ? (cd || tc) : cd, tc)
        } else if (s && s !== 'idle') {
          setStep(s)
          setProgressPct(pct)
          onProgressRef.current?.(pct, cd, tc)
        }
      } catch { /* 网络抖动忽略 */ }
    }

    poll()
    const id = setInterval(poll, 800)
    return () => clearInterval(id)
  }, [name, polling])

  const tooltip = `${name}${ip ? ` (${ip})` : ''}${step ? ` · ${step}` : ''}`

  return (
    <Box sx={{ textAlign: 'center', minWidth: 64 }}>
      <Tooltip title={tooltip}>
        <Box sx={{ position: 'relative', display: 'inline-flex' }}>
          <CircularProgress
            variant="determinate"
            value={progressPct}
            size={52}
            thickness={5}
            aria-label={`${name} ${Math.round(progressPct)}%`}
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
              {step ? `${Math.round(progressPct)}%` : '…'}
            </Typography>
          </Box>
        </Box>
      </Tooltip>
      <Typography variant="caption" noWrap sx={{ display: 'block', maxWidth: 72, mx: 'auto', fontWeight: 600 }}>
        {name}
      </Typography>
    </Box>
  )
}

function EmptySlot({ label }: { label: string }) {
  return (
    <Box sx={{ textAlign: 'center', minWidth: 64, opacity: 0.6 }}>
      <Box sx={{
        width: 52, height: 52, borderRadius: '50%', border: '1px dashed',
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

const BatchCollectionPanel: React.FC<BatchCollectionPanelProps> = React.memo(
  ({ running, statuses, devices, concurrency, onDeviceProgress }) => {
    const { t } = useI18n()
    const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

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

    // 完成一台 → 触发一次“数据流入大环”的动画
    const prevActiveRef = useRef<string[]>([])
    const [flightId, setFlightId] = useState(0)
    const [flightColor, setFlightColor] = useState('success.main')
    const activeKey = activeNames.join('|')
    useEffect(() => {
      const previous = prevActiveRef.current
      const current = new Set(activeNames)
      const finished = previous.filter(
        (name) => !current.has(name) && isDone(statuses[name]?.status),
      )
      if (finished.length > 0) {
        const status = statuses[finished[finished.length - 1]]?.status
        setFlightColor(
          status === 'success'
            ? 'success.main'
            : status === 'partial'
              ? 'warning.main'
              : 'error.main',
        )
        setFlightId((id) => id + 1)
      }
      prevActiveRef.current = activeNames
      // activeNames 由 statuses 推导；activeKey 避免数组引用每次都变
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeKey, statuses])

    const slotCount = Math.max(1, Math.min(8, concurrency || 1))
    const slots = Array.from({ length: slotCount }, (_, i) => {
      const name = activeNames[i]
      if (!name) return <EmptySlot key={`empty-${i}`} label={t('collect.slotIdle')} />
      const dev = deviceMap.get(name)
      return (
        <SlotRing
          key={name}
          name={name}
          ip={dev?.ip || ''}
          polling={running}
          onProgress={(pct, cd, tc) => onDeviceProgress?.(name, pct, cd, tc)}
        />
      )
    })

    return (
      <>
        {running && totalCount > 0 && (
          <Paper sx={{ p: 2, mb: 3 }}>
            <Typography variant="subtitle2" sx={{ mb: 1.5, fontWeight: 600 }}>
              {t('collect.title')} · {t('collect.inProgressCount').replace('{count}', String(activeNames.length))}
            </Typography>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Box
                sx={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}
                aria-label={`${t('collect.totalProgress')} ${Math.round(overallPct)}% (${doneCount}/${totalCount})`}
              >
                <CircularProgress
                  variant="determinate"
                  value={overallPct}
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
                    {Math.round(overallPct)}%
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {doneCount}/{totalCount}
                  </Typography>
                </Box>
              </Box>

              {/* 数据流通道：虚线向总环流动；完成一台时放一个光点向左飞入 */}
              <Box sx={{
                flex: 1, minWidth: 60, position: 'relative', height: 80,
                display: { xs: 'none', sm: 'block' },
              }}>
                <Box sx={{
                  position: 'absolute', top: '50%', left: 0, right: 0, height: 2,
                  transform: 'translateY(-50%)',
                  background: 'repeating-linear-gradient(90deg, rgba(45,212,110,0.55) 0 8px, transparent 8px 16px)',
                  animation: reduceMotion ? 'none' : 'flowDash 1.2s linear infinite',
                  '@keyframes flowDash': {
                    from: { backgroundPosition: '0 0' },
                    to: { backgroundPosition: '16px 0' },
                  },
                }} />
                <Box sx={{
                  position: 'absolute', top: '50%', left: 0,
                  transform: 'translate(-50%, -50%)', width: 0, height: 0,
                  borderTop: '5px solid transparent', borderBottom: '5px solid transparent',
                  borderRight: '8px solid', borderRightColor: 'success.main',
                }} />
                {flightId > 0 && !reduceMotion && (
                  <Box
                    key={flightId}
                    sx={{
                      position: 'absolute', top: '50%', right: 0, width: 10, height: 10,
                      borderRadius: '50%', bgcolor: flightColor, color: flightColor,
                      boxShadow: '0 0 12px currentColor',
                      animation: 'flowIn 0.7s ease-in forwards',
                      '@keyframes flowIn': {
                        '0%': { right: 0, opacity: 0, transform: 'translateY(-50%) scale(0.6)' },
                        '15%': { opacity: 1 },
                        '100%': { right: 'calc(100% - 10px)', opacity: 0, transform: 'translateY(-50%) scale(1)' },
                      },
                    }}
                  />
                )}
              </Box>

              <Box sx={{
                display: 'grid',
                gridTemplateColumns: `repeat(${slotCount}, 68px)`,
                gap: 1,
                flexShrink: 0,
              }}>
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
