import React, { useEffect, useRef, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Paper, TextField, ToggleButton, ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { useI18n } from '../../i18n'
import { workbenchApi } from '../../services/api'
import { parseApiError } from '../../shared/apiError'
import type { WorkbenchCheckResponse } from '../../types'

export interface FillRequest {
  id: number
  text: string
  mode: 'show' | 'config'
}

interface CommandConsoleProps {
  sessionId: string | null
  privileged: boolean
  fillRequest: FillRequest | null
  onConfigChanged: () => void
  onSessionDead: () => void
}

interface LogEntry {
  id: number
  commandText: string
  mode: 'show' | 'config'
  status: string
  output: string
  error: string
  saved: boolean
  configChanged: boolean
  durationMs: number
}

/** 中间命令控制台：预检 → 执行（配置模式二次确认）→ 输出日志。 */
const CommandConsole: React.FC<CommandConsoleProps> = ({
  sessionId, privileged, fillRequest, onConfigChanged, onSessionDead,
}) => {
  const { t } = useI18n()
  const [mode, setMode] = useState<'show' | 'config'>('show')
  const [text, setText] = useState('')
  const [check, setCheck] = useState<WorkbenchCheckResponse | null>(null)
  const [checking, setChecking] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [save, setSave] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const logId = useRef(0)
  const logEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    logEndRef.current?.scrollIntoView?.({ block: 'end' })
  }, [logs])

  const doCheck = async (nextText: string, nextMode: 'show' | 'config') => {
    if (!nextText.trim()) return
    setChecking(true); setError('')
    try {
      setCheck(await workbenchApi.check(nextText, nextMode))
    } catch (e) {
      setCheck(null); setError(parseApiError(e).message)
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    if (!fillRequest) return
    setText(fillRequest.text)
    setMode(fillRequest.mode)
    setCheck(null)
    void doCheck(fillRequest.text, fillRequest.mode)
    // fillRequest.id 变化才应用（同一文本重复填入也应生效）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fillRequest?.id])

  const execute = async () => {
    if (!sessionId) return
    setExecuting(true); setError('')
    try {
      const res = await workbenchApi.execute(sessionId, { text, mode, save })
      const entry: LogEntry = {
        id: ++logId.current,
        commandText: text,
        mode,
        status: res.status,
        output: res.output,
        error: res.error,
        saved: res.saved,
        configChanged: res.config_changed,
        durationMs: res.duration_ms,
      }
      setLogs((prev) => [...prev, entry])
      if (res.config_changed) onConfigChanged()
      if (res.saved) setSave(false)
      if (!res.session_alive) onSessionDead()
    } catch (e) {
      const info = parseApiError(e)
      setError(info.message)
      if (info.status === 410) onSessionDead()
    } finally {
      setExecuting(false)
      setConfirmOpen(false)
    }
  }

  const blocked = Boolean(check?.blocked?.length || check?.mode_errors?.length)
  const canExecute = Boolean(sessionId && text.trim() && check && !blocked) && !executing
  const statusColor = (status: string) =>
    status === 'success' ? 'success' : status === 'blocked' ? 'warning' : 'error'

  return (
    <Paper sx={{ p: 1.5, height: '72vh', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {t('workbench.consoleTitle')}
        </Typography>
        <ToggleButtonGroup size="small" exclusive value={mode}
          onChange={(_, value: 'show' | 'config' | null) => {
            if (value) { setMode(value); setCheck(null); setSave(false) }
          }}>
          <ToggleButton value="show">{t('workbench.modeShow')}</ToggleButton>
          <ToggleButton value="config" disabled={!privileged}>
            {t('workbench.modeConfig')}
          </ToggleButton>
        </ToggleButtonGroup>
        {mode === 'config' && (
          <FormControlLabel sx={{ ml: 'auto' }}
            control={<Checkbox size="small" checked={save}
              onChange={(e) => setSave(e.target.checked)} />}
            label={<Typography variant="caption">{t('workbench.saveConfig')}</Typography>} />
        )}
      </Box>
      <TextField multiline minRows={4} maxRows={8} fullWidth size="small"
        value={text}
        onChange={(e) => { setText(e.target.value); setCheck(null) }}
        placeholder={t('workbench.commandPlaceholder')}
        InputProps={{ sx: { fontFamily: '"Fira Code", monospace', fontSize: '0.72rem' } }} />
      {mode === 'config' && (
        <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('workbench.saveHint')}
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
        <Button size="small" variant="outlined" disabled={!text.trim() || checking}
          onClick={() => doCheck(text, mode)}>
          {t('workbench.precheck')}
        </Button>
        <Button size="small" variant="contained" disabled={!canExecute}
          onClick={() => { if (mode === 'config') setConfirmOpen(true); else void execute() }}>
          {executing ? t('workbench.executing') : t('workbench.execute')}
        </Button>
        {logs.length > 0 && (
          <Button size="small" color="inherit" sx={{ ml: 'auto' }}
            onClick={() => setLogs([])}>{t('workbench.clearConsole')}</Button>
        )}
      </Box>
      {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      {check?.blocked?.map((b) => (
        <Alert key={`b-${b.cmd}`} severity="error" sx={{ mt: 1 }}>
          {b.cmd}：{b.reason}
        </Alert>
      ))}
      {check?.mode_errors?.map((b) => (
        <Alert key={`m-${b.cmd}`} severity="warning" sx={{ mt: 1 }}>
          {b.cmd}：{b.reason}
        </Alert>
      ))}
      {check?.warnings?.map((w) => (
        <Alert key={`w-${w.cmd}`} severity="warning" sx={{ mt: 1 }}>
          {w.cmd}：{w.reason}
        </Alert>
      ))}
      <Box sx={{ flex: 1, overflow: 'auto', mt: 1 }}>
        {logs.length === 0 ? (
          <Typography variant="caption" color="text.secondary">
            {t('workbench.outputEmpty')}
          </Typography>
        ) : logs.map((entry) => (
          <Box key={entry.id} sx={{ mb: 1, p: 1, borderRadius: 1, bgcolor: 'background.default' }}>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.5 }}>
              <Chip size="small" color={statusColor(entry.status) as any}
                label={entry.status === 'success' ? t('workbench.statusSuccess')
                  : entry.status === 'blocked' ? t('workbench.statusBlocked')
                    : t('workbench.statusFailed')} />
              <Typography variant="caption" color="text.secondary">
                {entry.mode} · {entry.durationMs}ms
                {entry.configChanged ? ` · ${entry.saved ? t('workbench.saved') : t('workbench.notSaved')}` : ''}
              </Typography>
            </Box>
            <pre style={{ margin: 0, fontFamily: '"Fira Code", monospace', fontSize: '0.68rem',
                          whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#94A3B8' }}>
              {entry.output || entry.error}
            </pre>
          </Box>
        ))}
        <div ref={logEndRef} />
      </Box>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>{t('workbench.configConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('workbench.configConfirmBody').replace('{device}', '')}
          </Typography>
          <pre style={{ margin: 0, fontFamily: '"Fira Code", monospace', fontSize: '0.72rem',
                        whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{text}</pre>
          <Typography variant="caption" color={save ? 'success.main' : 'warning.main'}
            sx={{ display: 'block', mt: 1 }}>
            {save ? t('workbench.saveConfig') : t('workbench.notSaved')}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>{t('workbench.cancel')}</Button>
          <Button color="warning" variant="contained" onClick={() => void execute()}>
            {t('workbench.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  )
}

export default CommandConsole
