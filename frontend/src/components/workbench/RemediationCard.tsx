import React from 'react'
import {
  Alert, Box, Button, Chip, CircularProgress, Typography,
} from '@mui/material'
import { AutoAwesome, ContentCopy, MyLocation } from '@mui/icons-material'
import { useI18n } from '../../i18n'
import { groupSuggestedCommands, platformLabel } from '../../pages/workbenchPolicy'
import type { WorkbenchSuggestion } from '../../types'

export interface AiState {
  loading?: boolean
  error?: string
  errorCode?: string
  suggestion?: WorkbenchSuggestion
  fallback?: WorkbenchSuggestion
}

interface RemediationCardProps {
  state?: AiState
  disabled?: boolean
  disabledReason?: string
  platform?: string
  onAnalyze: () => void
  onFill: (text: string, mode: 'show' | 'config') => void
  onLocate: (lines: number[]) => void
}

const RISK_LABEL: Record<string, string> = {
  low: 'workbench.riskLow', medium: 'workbench.riskMedium', high: 'workbench.riskHigh',
}
const CONFIDENCE_LABEL: Record<string, string> = {
  high: 'workbench.confidenceHigh', medium: 'workbench.confidenceMedium',
  low: 'workbench.confidenceLow',
}

/** 单条 finding 的 AI 建议：按平台给出命令 + 简洁说明；只填入，不执行。 */
const RemediationCard: React.FC<RemediationCardProps> = ({
  state, disabled, disabledReason, platform, onAnalyze, onFill, onLocate,
}) => {
  const { t } = useI18n()
  const result = state?.suggestion || state?.fallback
  const isFallback = !state?.suggestion && Boolean(state?.fallback)

  if (state?.loading) {
    return (
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
        <CircularProgress size={16} />
        <Typography variant="caption" color="text.secondary">
          {t('workbench.aiLoading')} · {t('workbench.aiLocalOnly')}
        </Typography>
      </Box>
    )
  }

  if (!result) {
    return (
      <Box sx={{ mt: 0.5 }}>
        <Button size="small" startIcon={<AutoAwesome sx={{ fontSize: 14 }} />}
          disabled={disabled} onClick={onAnalyze}
          sx={{ fontSize: '0.65rem' }}>
          {t('workbench.aiAnalyze')}
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          {disabled && disabledReason ? disabledReason : t('workbench.aiLocalOnly')}
        </Typography>
        {state?.error && (
          <Alert severity="error" sx={{ mt: 1 }}>{state.error}</Alert>
        )}
      </Box>
    )
  }

  const grouped = groupSuggestedCommands(result.suggested_commands || [])
  const platformText = platformLabel(result.platform || platform)
  const renderCommands = (commands: typeof grouped.show, mode: 'show' | 'config') => {
    if (commands.length === 0) return null
    return (
      <Box sx={{ mt: 1 }}>
        <Typography variant="caption" color="text.secondary">
          {mode === 'show' ? t('workbench.modeShow') : t('workbench.modeConfig')}
        </Typography>
        {commands.map((cmd) => (
          <Box key={`${mode}-${cmd.command}`} sx={{
            mt: 0.5, p: 0.75, borderRadius: 1,
            bgcolor: 'rgba(2,6,23,0.55)', border: '1px solid', borderColor: 'divider',
          }}>
            <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
              <Chip size="small" label={platformText}
                sx={{ height: 17, fontSize: '0.58rem' }} />
              <Chip size="small"
                label={t(RISK_LABEL[cmd.risk] || 'workbench.riskMedium')}
                color={cmd.risk === 'high' ? 'error' : cmd.risk === 'medium' ? 'warning' : 'success'}
                variant="outlined" sx={{ height: 17, fontSize: '0.58rem' }} />
              {cmd.check?.blocked && (
                <Chip size="small" label={t('workbench.aiBlocked')} color="error"
                  sx={{ height: 17, fontSize: '0.58rem' }} />
              )}
              <Box sx={{ ml: 'auto', display: 'flex', gap: 0.5 }}>
                <Button size="small" startIcon={<ContentCopy sx={{ fontSize: 12 }} />}
                  sx={{ fontSize: '0.58rem', minWidth: 0 }}
                  onClick={() => { void navigator.clipboard?.writeText(cmd.command) }}>
                  {t('workbench.copy')}
                </Button>
                <Button size="small"
                  disabled={Boolean(cmd.check?.blocked)}
                  onClick={() => onFill(cmd.command, mode)}
                  sx={{ fontSize: '0.58rem', minWidth: 0 }}>
                  {mode === 'show' ? t('workbench.aiFillShow') : t('workbench.aiFillConfig')}
                </Button>
              </Box>
            </Box>
            <pre style={{ margin: '4px 0', fontFamily: '"Fira Code", monospace',
                          fontSize: '0.68rem', whiteSpace: 'pre-wrap',
                          wordBreak: 'break-all', color: '#5CE68C' }}>{cmd.command}</pre>
            {cmd.explanation && (
              <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>
                {cmd.explanation}
              </Typography>
            )}
            {cmd.check?.blocked && cmd.check.blocked_reason && (
              <Typography variant="caption" sx={{ display: 'block', color: 'error.main' }}>
                {cmd.check.blocked_reason}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
    )
  }

  return (
    <Box sx={{ mt: 1, p: 1, borderRadius: 1, border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip size="small" color={isFallback ? 'default' : 'primary'}
          label={isFallback ? t('workbench.aiFallback') : 'AI'} sx={{ height: 18, fontSize: '0.58rem' }} />
        {result.provider && (
          <Typography variant="caption" color="text.secondary">
            {t('workbench.aiProvider')}: {result.provider}
          </Typography>
        )}
        {result.confidence && (
          <Chip size="small" variant="outlined"
            label={t(CONFIDENCE_LABEL[result.confidence] || 'workbench.confidenceLow')}
            sx={{ height: 18, fontSize: '0.58rem', ml: 'auto' }} />
        )}
      </Box>

      {state?.error && <Alert severity="warning" sx={{ mt: 1 }}>{state.error}</Alert>}
      <Typography variant="body2" sx={{ mt: 0.5, fontSize: '0.75rem', fontWeight: 600 }}>
        {result.summary}
      </Typography>

      {result.evidence_lines?.length > 0 && (
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5, alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary">
            {t('workbench.aiEvidence')}:
          </Typography>
          {result.evidence_lines.map((ln) => (
            <Chip key={ln} size="small" icon={<MyLocation sx={{ fontSize: 11 }} />}
              label={`L${ln}`} onClick={() => onLocate([ln])}
              sx={{ height: 17, fontSize: '0.56rem', cursor: 'pointer' }} />
          ))}
        </Box>
      )}

      {renderCommands(grouped.show, 'show')}
      {renderCommands(grouped.config, 'config')}

      {(result.suggested_commands || []).length === 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {t('workbench.aiNoCommands')}
        </Typography>
      )}

      {result.caveats?.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <Typography variant="caption" color="warning.main">
            {t('workbench.aiCaveats')}:
          </Typography>
          {result.caveats.map((c, i) => (
            <Typography key={i} variant="caption" color="text.secondary"
              sx={{ display: 'block' }}>· {c}</Typography>
          ))}
        </Box>
      )}

      {result.snippet?.text && (
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: 'pointer', fontSize: '0.65rem', color: '#94A3B8' }}>
            {t('workbench.aiSnippet')}
          </summary>
          <pre style={{ margin: '4px 0', fontFamily: '"Fira Code", monospace',
                        fontSize: '0.62rem', whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all', color: '#94A3B8' }}>{result.snippet.text}</pre>
        </details>
      )}

      <Alert severity="info" sx={{ mt: 1, py: 0 }}>
        {t('workbench.aiNeverAutoRun')}
      </Alert>
    </Box>
  )
}

export default RemediationCard
