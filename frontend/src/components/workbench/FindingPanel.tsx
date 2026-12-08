import React, { useEffect, useMemo, useState } from 'react'
import {
  Box, Button, Chip, MenuItem, Paper, Select, Typography,
} from '@mui/material'
import { ArrowBackIosNew, ArrowForwardIos } from '@mui/icons-material'
import { useI18n } from '../../i18n'
import { EXEMPT_COLOR, findingColor, isExempted } from '../../shared/auditFindings'
import type { WorkbenchFinding } from '../../types'

interface FindingPanelProps {
  findings: WorkbenchFinding[]
  selectedKey: string | null
  onSelect: (key: string) => void
  onLocate: (lines: number[]) => void
  /** 高级功能（AI 建议）由父组件注入，避免面板耦合请求逻辑 */
  renderExtra?: (finding: WorkbenchFinding) => React.ReactNode
  height?: string
}

function shortLabel(f: WorkbenchFinding): string {
  const title = f.title || f.rule_id
  return title.length > 18 ? `${title.slice(0, 18)}…` : title
}

/** 右侧审计发现：一页一条卡片，用顶部标签切换；避免长列表滚动。 */
const FindingPanel: React.FC<FindingPanelProps> = ({
  findings, selectedKey, onSelect, onLocate, renderExtra, height,
}) => {
  const { t } = useI18n()
  const [level, setLevel] = useState('')
  const [source, setSource] = useState('')

  const levels = useMemo(() => Array.from(new Set(findings.map((f) => f.level))), [findings])
  const sources = useMemo(() => Array.from(new Set(findings.map((f) => f.source))), [findings])
  const shown = useMemo(() => findings.filter(
    (f) => (!level || f.level === level) && (!source || f.source === source)),
    [findings, level, source])

  // 当前页：优先父组件的选中项；过滤后不在列表里则回到第一条
  const index = useMemo(() => {
    const found = shown.findIndex((f) => f.key === selectedKey)
    return found >= 0 ? found : 0
  }, [shown, selectedKey])
  const current = shown[index] as WorkbenchFinding | undefined

  useEffect(() => {
    if (shown.length > 0 && !shown.some((f) => f.key === selectedKey)) {
      onSelect(shown[0].key)
    }
  }, [shown, selectedKey, onSelect])

  const goto = (next: number) => {
    if (shown.length === 0) return
    const idx = Math.max(0, Math.min(shown.length - 1, next))
    onSelect(shown[idx].key)
  }

  return (
    <Paper sx={{ p: 1.5, height: height || '72vh', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {t('workbench.findingsTitle')} {shown.length > 0 ? `${index + 1}/${shown.length}` : '0'}
        </Typography>
        <Select size="small" displayEmpty value={level}
          onChange={(e) => setLevel(e.target.value)} sx={{ fontSize: '0.72rem' }}>
          <MenuItem value="">{t('workbench.filterLevel')}</MenuItem>
          {levels.map((lv) => <MenuItem key={lv} value={lv}>{lv}</MenuItem>)}
        </Select>
        <Select size="small" displayEmpty value={source}
          onChange={(e) => setSource(e.target.value)} sx={{ fontSize: '0.72rem' }}>
          <MenuItem value="">{t('workbench.filterSource')}</MenuItem>
          {sources.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
        </Select>
      </Box>

      {/* 标签切换条：一条发现一个标签，颜色随档位 */}
      <Box sx={{ display: 'flex', gap: 0.5, overflowX: 'auto', pb: 0.5, mb: 1, flexShrink: 0 }}>
        {shown.map((f, i) => {
          const c = findingColor(f)
          const active = i === index
          return (
            <Chip key={f.key} size="small" label={shortLabel(f)}
              onClick={() => onSelect(f.key)}
              sx={{
                height: 22, fontSize: '0.6rem', flexShrink: 0,
                bgcolor: active ? c.bg : 'transparent',
                color: active ? c.text : 'text.secondary',
                border: `1px solid ${active ? c.border : 'rgba(148,163,184,0.25)'}`,
                fontWeight: active ? 700 : 400,
              }} />
          )
        })}
      </Box>

      <Box sx={{ flex: 1, overflow: 'auto', minHeight: 0 }}>
        {!current ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
            {t('workbench.noFindings')}
          </Typography>
        ) : (
          <Box sx={{
            p: 1.25, borderRadius: 1, bgcolor: 'rgba(148,163,184,0.04)',
            borderLeft: `3px solid ${findingColor(current).border}`,
          }}>
            <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap', mb: 0.5 }}>
              <Chip size="small" label={current.level}
                sx={{
                  height: 18, fontSize: '0.6rem',
                  bgcolor: findingColor(current).bg, color: findingColor(current).text,
                }} />
              {isExempted(current) && (
                <Chip size="small" label={current.exempt?.exception_id}
                  sx={{ height: 18, fontSize: '0.6rem', bgcolor: EXEMPT_COLOR.bg, color: EXEMPT_COLOR.text }} />
              )}
              <Chip size="small" label={current.source} variant="outlined"
                sx={{ height: 18, fontSize: '0.6rem', color: 'text.secondary', borderColor: 'divider' }} />
              <Typography variant="caption" sx={{
                fontFamily: '"Fira Code", monospace', fontSize: '0.6rem', color: 'text.secondary' }}>
                {current.rule_id}
              </Typography>
            </Box>
            <Typography variant="body2" sx={{ fontWeight: 600, fontSize: '0.8rem', mb: 0.5 }}>
              {current.title}
            </Typography>
            {current.detail && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                {current.detail}
              </Typography>
            )}
            {current.current && (
              <pre style={{
                margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(2,6,23,0.6)',
                fontFamily: '"Fira Code", monospace', fontSize: '0.64rem',
                whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#94A3B8',
              }}>{current.current}</pre>
            )}
            {current.fix && (
              <pre style={{
                margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(45,212,110,0.06)',
                fontFamily: '"Fira Code", monospace', fontSize: '0.64rem',
                whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#5CE68C',
              }}>{current.fix.trimEnd()}</pre>
            )}
            {current.why && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                {current.why}
              </Typography>
            )}
            {current.note && (
              <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'warning.main' }}>
                {current.note}
              </Typography>
            )}
            <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
              {current.lines?.length > 0 && (
                <Button size="small" sx={{ fontSize: '0.6rem', minWidth: 0 }}
                  onClick={() => onLocate(current.lines)}>
                  {t('workbench.locateFinding')}
                </Button>
              )}
            </Box>
            {renderExtra?.(current)}
          </Box>
        )}
      </Box>

      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, pt: 0.5 }}>
        <Button size="small" startIcon={<ArrowBackIosNew sx={{ fontSize: 12 }} />}
          disabled={index <= 0} onClick={() => goto(index - 1)}
          sx={{ fontSize: '0.62rem' }}>
          {t('workbench.prevFinding')}
        </Button>
        <Typography variant="caption" color="text.secondary">
          {shown.length > 0 ? `${index + 1} / ${shown.length}` : '0'}
        </Typography>
        <Button size="small" endIcon={<ArrowForwardIos sx={{ fontSize: 12 }} />}
          disabled={index >= shown.length - 1} onClick={() => goto(index + 1)}
          sx={{ fontSize: '0.62rem' }}>
          {t('workbench.nextFinding')}
        </Button>
      </Box>
    </Paper>
  )
}

export default FindingPanel
