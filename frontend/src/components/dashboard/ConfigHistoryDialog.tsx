import React from 'react'
import {
  AppBar, Box, Dialog, IconButton, Paper, Toolbar, Typography,
} from '@mui/material'
import { Close } from '@mui/icons-material'
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer,
  Tooltip as RechartsTooltip, XAxis, YAxis,
} from 'recharts'
import { useI18n } from '../../i18n'

export interface HeatmapCell {
  delta: number | null
  prev: number | null
  next: number | null
}

export interface HeatmapData {
  devices: string[]
  columns: string[]
  /** 每列对应的起始周（与 columns 等长），用于 tooltip / aria-label 的完整区间 */
  fromWeeks?: string[]
  grid: HeatmapCell[][]
}

interface Props {
  open: boolean
  onClose: () => void
  trendData: Array<Record<string, string | number>>
  trendDevices: string[]
  heatmap: HeatmapData
  lineColors: string[]
  colorFor: (delta: number | null) => string
}

const AXIS = '#94A3B8'

const LegendDot: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
    <Box sx={{ width: 12, height: 12, borderRadius: 0.5, bgcolor: color, border: '1px solid rgba(255,255,255,0.18)' }} />
    <Typography variant="caption" color="text.secondary">{label}</Typography>
  </Box>
)

const ConfigHistoryDialog: React.FC<Props> = ({
  open, onClose, trendData, trendDevices, heatmap, lineColors, colorFor,
}) => {
  const { t } = useI18n()

  return (
    <Dialog fullScreen open={open} onClose={onClose} PaperProps={{ sx: { bgcolor: 'background.default' } }}>
      <AppBar position="sticky" color="inherit" elevation={0}
        sx={{ bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
        <Toolbar variant="dense" sx={{ minHeight: 56 }}>
          <Typography sx={{ flex: 1, fontWeight: 700 }}>
            {t('dashboard.configHistoryAll')} · {trendDevices.length} 台
          </Typography>
          <IconButton aria-label={t('common.close')} onClick={onClose}>
            <Close />
          </IconButton>
        </Toolbar>
      </AppBar>

      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Paper sx={{ p: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t('dashboard.chartConfigHistory')}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              共 {trendDevices.length} 台有变化
            </Typography>
          </Box>
          <Box
            role="img"
            aria-label={t('dashboard.trendA11y')
              .replace('{devices}', String(trendDevices.length))
              .replace('{weeks}', String(trendData.length))}
            sx={{ width: '100%', height: '42vh', minHeight: 300 }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData} margin={{ top: 8, right: 24, left: 8, bottom: 4 }}>
                <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" />
                <XAxis dataKey="week" tick={{ fill: AXIS, fontSize: 12 }} axisLine={{ stroke: '#1E293B' }} tickLine={false} />
                <YAxis tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} width={56} />
                <RechartsTooltip
                  contentStyle={{ backgroundColor: '#0F1223', border: '1px solid #1E293B', borderRadius: 6, fontSize: '0.8rem', color: '#F8FAFC' }}
                  labelStyle={{ color: AXIS }}
                />
                <Legend wrapperStyle={{ fontSize: '0.75rem', color: AXIS }} iconType="line" iconSize={12} />
                {trendDevices.map((device, i) => (
                  <Line
                    key={device}
                    type="monotone"
                    dataKey={device}
                    name={device}
                    stroke={lineColors[i % lineColors.length]}
                    strokeWidth={2}
                    strokeDasharray={i % 2 === 1 ? '6 3' : undefined}
                    dot={{ r: 3, strokeWidth: 1 }}
                    isAnimationActive={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </Box>
        </Paper>

        <Paper sx={{ p: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t('dashboard.chartHeatmap')}
            </Typography>
            <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
              <LegendDot color={colorFor(50)} label={t('dashboard.heatmapAdded')} />
              <LegendDot color={colorFor(-50)} label={t('dashboard.heatmapRemoved')} />
              <LegendDot color="#1E293B" label={t('dashboard.heatmapNoChange')} />
            </Box>
          </Box>

          <Box sx={{ display: 'flex', overflowX: 'auto' }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', flexShrink: 0, pr: 1 }}>
              <Box sx={{ height: 28 }} />
              {heatmap.devices.map((d) => (
                <Box key={d} sx={{ height: 30, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                  <Typography sx={{ fontSize: 11, fontFamily: '"Fira Code", monospace', color: AXIS, whiteSpace: 'nowrap' }}>
                    {d}
                  </Typography>
                </Box>
              ))}
            </Box>
            <Box sx={{ flex: 1, overflowX: 'auto' }}>
              <Box sx={{ display: 'flex', height: 28 }}>
                {heatmap.columns.map((col) => (
                  <Box key={col} sx={{ flex: 1, minWidth: 64, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Typography sx={{ fontSize: 10, color: AXIS, whiteSpace: 'nowrap' }}>{col}</Typography>
                  </Box>
                ))}
              </Box>
              {heatmap.devices.map((d, ri) => (
                <Box key={d} sx={{ display: 'flex', height: 30 }}>
                  {heatmap.grid[ri]?.map((cell, ci) => {
                    // 列头只显示结束周；完整区间（W23 → W24）放在 aria-label / title 里
                    const endLabel = heatmap.columns[ci]
                    const startLabel = heatmap.fromWeeks?.[ci]
                    const relative = startLabel ? `（相对 ${startLabel}）` : ''
                    const label = cell.delta !== null
                      ? `${d} 在 ${endLabel}${relative}：${cell.delta > 0 ? '+' : ''}${cell.delta} 行`
                      : `${d} 在 ${endLabel}${relative}：${t('dashboard.chartHeatmapNodata')}`
                    return (
                      <Box
                        key={ci}
                        role="img"
                        aria-label={label}
                        title={label}
                        sx={{
                          flex: 1, minWidth: 64, display: 'flex', alignItems: 'center', justifyContent: 'center',
                          bgcolor: colorFor(cell.delta),
                          border: '1px solid rgba(255,255,255,0.06)',
                        }}
                      >
                        {cell.delta !== null ? (
                          <Typography sx={{ fontSize: 11, fontWeight: 700, color: cell.delta === 0 ? AXIS : '#F8FAFC', fontFamily: '"Fira Code", monospace' }}>
                            {cell.delta === 0 ? '0' : `${cell.delta > 0 ? '+' : ''}${cell.delta}`}
                          </Typography>
                        ) : (
                          <Typography sx={{ fontSize: 11, color: '#475569' }}>—</Typography>
                        )}
                      </Box>
                    )
                  })}
                </Box>
              ))}
            </Box>
          </Box>
        </Paper>
      </Box>
    </Dialog>
  )
}

export default ConfigHistoryDialog
