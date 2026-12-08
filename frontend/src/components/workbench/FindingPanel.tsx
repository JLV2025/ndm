import React, { useMemo, useState } from 'react'
import {
  Box, Button, Chip, MenuItem, Paper, Select, Typography,
} from '@mui/material'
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
}

/** 右侧审计发现列表：按档位/来源过滤，卡片展示现状与规则修复模板。 */
const FindingPanel: React.FC<FindingPanelProps> = ({
  findings, selectedKey, onSelect, onLocate, renderExtra,
}) => {
  const { t } = useI18n()
  const [level, setLevel] = useState('')
  const [source, setSource] = useState('')

  const levels = useMemo(() => Array.from(new Set(findings.map((f) => f.level))), [findings])
  const sources = useMemo(() => Array.from(new Set(findings.map((f) => f.source))), [findings])
  const shown = findings.filter(
    (f) => (!level || f.level === level) && (!source || f.source === source))

  return (
    <Paper sx={{ p: 1.5, height: '72vh', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {t('workbench.findingsTitle')} ({shown.length}/{findings.length})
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
      <Box sx={{ flex: 1, overflow: 'auto' }}>
        {shown.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
            {t('workbench.noFindings')}
          </Typography>
        ) : shown.map((f) => {
          const c = findingColor(f)
          return (
            <Box key={f.key}
              onClick={() => onSelect(f.key)}
              sx={{
                p: 1.25, mb: 1, borderRadius: 1,
                bgcolor: selectedKey === f.key ? 'rgba(45,212,110,0.07)' : 'rgba(148,163,184,0.04)',
                borderLeft: `3px solid ${c.border}`,
                cursor: 'pointer',
              }}>
              <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap', mb: 0.5 }}>
                <Chip size="small" label={f.level}
                  sx={{ height: 18, fontSize: '0.6rem', bgcolor: c.bg, color: c.text }} />
                {isExempted(f) && (
                  <Chip size="small" label={f.exempt?.exception_id}
                    sx={{ height: 18, fontSize: '0.6rem', bgcolor: EXEMPT_COLOR.bg, color: EXEMPT_COLOR.text }} />
                )}
                <Chip size="small" label={f.source} variant="outlined"
                  sx={{ height: 18, fontSize: '0.6rem', color: 'text.secondary', borderColor: 'divider' }} />
                <Typography variant="caption" sx={{
                  fontFamily: '"Fira Code", monospace', fontSize: '0.6rem', color: 'text.secondary' }}>
                  {f.rule_id}
                </Typography>
              </Box>
              <Typography variant="body2" sx={{ fontWeight: 600, fontSize: '0.78rem', mb: 0.5 }}>
                {f.title}
              </Typography>
              {f.current && (
                <pre style={{ margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(2,6,23,0.6)',
                              fontFamily: '"Fira Code", monospace', fontSize: '0.64rem',
                              whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#94A3B8' }}>
                  {f.current}
                </pre>
              )}
              {f.fix && (
                <pre style={{ margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(45,212,110,0.06)',
                              fontFamily: '"Fira Code", monospace', fontSize: '0.64rem',
                              whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#5CE68C' }}>
                  {f.fix.trimEnd()}
                </pre>
              )}
              {f.why && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                  {f.why}
                </Typography>
              )}
              {f.note && (
                <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'warning.main' }}>
                  {f.note}
                </Typography>
              )}
              <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
                {f.lines?.length > 0 && (
                  <Button size="small" sx={{ fontSize: '0.6rem', minWidth: 0 }}
                    onClick={(e) => { e.stopPropagation(); onLocate(f.lines) }}>
                    {t('workbench.locateFinding')}
                  </Button>
                )}
              </Box>
              {renderExtra?.(f)}
            </Box>
          )
        })}
      </Box>
    </Paper>
  )
}

export default FindingPanel
