import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert, Box, CircularProgress, Paper, TextField, Typography,
} from '@mui/material'
import { useI18n } from '../../i18n'
import { buildLineFindingsMap, findingColor } from '../../shared/auditFindings'
import type { WorkbenchFinding } from '../../types'

interface LiveConfigPanelProps {
  config: string
  findings: WorkbenchFinding[]
  loading: boolean
  error: string
  analysisError?: string
  auxWarnings?: string[]
  configHash?: string
  fetchedAt?: string
  storedAudit?: { week: string; collected_at: string; config_hash: string } | null
  focusLine: number | null
  onLocateFinding: (key: string) => void
  height?: string
}

/** 左侧实时配置：行号、搜索、finding 标红、点击定位。 */
const LiveConfigPanel: React.FC<LiveConfigPanelProps> = ({
  config, findings, loading, error, analysisError, auxWarnings,
  configHash, fetchedAt, storedAudit, focusLine, onLocateFinding, height,
}) => {
  const { t } = useI18n()
  const lines = useMemo(() => (config || '').split('\n'), [config])
  const lineFindings = useMemo(() => buildLineFindingsMap(findings), [findings])
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matchCount = useMemo(
    () => (query ? lines.filter((l) => l.toLowerCase().includes(query)).length : 0),
    [lines, query])
  const lineRefs = useRef<Map<number, HTMLElement>>(new Map())

  useEffect(() => {
    if (focusLine) {
      lineRefs.current.get(focusLine)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    }
  }, [focusLine])

  return (
    <Paper sx={{ p: 1.5, height: height || '72vh', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {t('workbench.configTitle')}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {t('workbench.configLines').replace('{count}', String(lines.length))}
        </Typography>
        {configHash && (
          <Typography variant="caption" color="text.secondary">
            {t('workbench.configHash').replace('{hash}', configHash)}
          </Typography>
        )}
        {fetchedAt && (
          <Typography variant="caption" color="text.secondary">
            {t('workbench.configReadAt').replace('{time}', fetchedAt)}
          </Typography>
        )}
      </Box>
      <TextField size="small" value={search} onChange={(e) => setSearch(e.target.value)}
        placeholder={t('workbench.configSearch')} sx={{ mb: 1 }} />
      {query && (
        <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5 }}>
          {matchCount > 0 ? `${matchCount}` : t('workbench.configNoMatch')}
        </Typography>
      )}
      {storedAudit && (
        <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5 }}>
          {t('workbench.storedAudit')
            .replace('{week}', storedAudit.week)
            .replace('{time}', storedAudit.collected_at)}
        </Typography>
      )}
      {analysisError && <Alert severity="warning" sx={{ mb: 1 }}>{analysisError}</Alert>}
      {(auxWarnings || []).map((w) => (
        <Alert key={w} severity="info" sx={{ mb: 1 }}>{w}</Alert>
      ))}
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      <Box sx={{ flex: 1, overflow: 'auto', bgcolor: 'background.default', borderRadius: 1 }}>
        {loading ? (
          <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>
        ) : (
          <Box sx={{ fontFamily: '"Fira Code", monospace', fontSize: '0.72rem', lineHeight: 1.6 }}>
            {lines.map((line, i) => {
              const ln = i + 1
              const fs = lineFindings.get(ln)
              const c = fs ? findingColor(fs[0]) : null
              const hit = query && line.toLowerCase().includes(query)
              return (
                <div key={ln} data-line={ln}
                  ref={(el) => {
                    if (el) lineRefs.current.set(ln, el)
                    else lineRefs.current.delete(ln)
                  }}
                  onClick={() => { if (fs) onLocateFinding(fs[0].key) }}
                  title={fs ? fs.map((f) => f.title).join('\n') : undefined}
                  style={{
                    display: 'flex', gap: 8, minHeight: '1.6em',
                    background: hit ? 'rgba(56,189,248,0.18)' : c?.bg,
                    borderLeft: c ? `3px solid ${c.border}` : '3px solid transparent',
                    cursor: fs ? 'pointer' : 'default',
                  }}>
                  <span style={{ flex: '0 0 46px', textAlign: 'right', color: '#475569', userSelect: 'none' }}>{ln}</span>
                  <span style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
                                 color: c ? c.text : '#94A3B8' }}>{line}</span>
                </div>
              )
            })}
          </Box>
        )}
      </Box>
    </Paper>
  )
}

export default LiveConfigPanel
