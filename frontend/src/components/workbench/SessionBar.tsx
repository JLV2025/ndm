import React, { useState } from 'react'
import {
  Alert, Autocomplete, Box, Button, Chip, Paper, TextField, Typography,
} from '@mui/material'
import { useI18n } from '../../i18n'
import { sessionManager } from '../../services/auth'
import type { Device, WorkbenchSession } from '../../types'
import { formatRemaining } from '../../pages/workbenchPolicy'

interface LoginPayload {
  username: string
  password: string
  enable_password?: string
  force?: boolean
}

interface SessionBarProps {
  devices: Device[]
  deviceName: string
  onDeviceChange: (name: string) => void
  session: WorkbenchSession | null
  idleRemaining: number
  hardRemaining: number
  loginLoading: boolean
  loginError: string
  loginErrorCode?: string
  onLogin: (payload: LoginPayload) => void
  onHeartbeat: () => void
  onClose: () => void
}

/** 顶部会话栏：设备选择 + 登录表单；登录后显示会话状态与 TTL。 */
const SessionBar: React.FC<SessionBarProps> = ({
  devices, deviceName, onDeviceChange, session,
  idleRemaining, hardRemaining, loginLoading, loginError, loginErrorCode,
  onLogin, onHeartbeat, onClose,
}) => {
  const { t } = useI18n()
  const saved = sessionManager.getSession()
  const [username, setUsername] = useState(saved?.username || '')
  const [password, setPassword] = useState(saved?.password || '')
  const [enablePassword, setEnablePassword] = useState('')

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      {!session ? (
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Autocomplete
            size="small" sx={{ width: 240 }}
            options={devices.map((d) => d.name)}
            value={deviceName || null}
            onChange={(_, value) => onDeviceChange(value || '')}
            renderInput={(params) => (
              <TextField {...params} label={t('workbench.selectDevice')}
                placeholder={t('workbench.devicePlaceholder')} />
            )}
          />
          <TextField size="small" label={t('workbench.username')} value={username}
            onChange={(e) => setUsername(e.target.value)} sx={{ width: 150 }} />
          <TextField size="small" type="password" label={t('workbench.password')}
            value={password} onChange={(e) => setPassword(e.target.value)} sx={{ width: 170 }} />
          <TextField size="small" type="password" label={t('workbench.enablePassword')}
            value={enablePassword} onChange={(e) => setEnablePassword(e.target.value)}
            helperText={t('workbench.enablePasswordHint')} sx={{ width: 200 }} />
          <Button variant="contained" disabled={!deviceName || !username || !password || loginLoading}
            onClick={() => onLogin({
              username,
              password,
              enable_password: enablePassword || undefined,
            })}>
            {loginLoading ? t('workbench.loggingIn') : t('workbench.login')}
          </Button>
          {loginLoading && (
            <Typography variant="caption" color="text.secondary" sx={{ width: '100%' }}>
              {t('workbench.loginSlowHint')}
            </Typography>
          )}
        </Box>
      ) : (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {session.device}
          </Typography>
          <Chip size="small" label={session.device_platform || session.device_type} />
          <Chip size="small" label={session.device_ip} variant="outlined" />
          <Chip size="small"
            color={session.privileged ? 'success' : 'warning'}
            label={session.privileged ? t('workbench.privileged') : t('workbench.notPrivileged')} />
          <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
            {t('workbench.sessionIdle')} {formatRemaining(idleRemaining)}
            {' · '}{t('workbench.sessionLifetime')} {formatRemaining(hardRemaining)}
          </Typography>
          {idleRemaining <= 120 && (
            <Button size="small" variant="outlined" color="warning" onClick={onHeartbeat}>
              {t('workbench.keepAlive')}
            </Button>
          )}
          <Button size="small" color="inherit" onClick={onClose} sx={{ ml: 'auto' }}>
            {t('workbench.closeSession')}
          </Button>
        </Box>
      )}
      {session?.enable_error && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {t('workbench.enableError').replace('{error}', session.enable_error)}
        </Alert>
      )}
      {loginError && <Alert severity="error" sx={{ mt: 1 }}>{loginError}</Alert>}
      {!session && loginErrorCode === 'device_busy' && (
        <Box sx={{ mt: 1, display: 'flex', gap: 1, alignItems: 'center' }}>
          <Button size="small" color="warning" variant="outlined"
            disabled={loginLoading}
            onClick={() => onLogin({
              username, password,
              enable_password: enablePassword || undefined,
              force: true,
            })}>
            {t('workbench.forceTakeover')}
          </Button>
          <Typography variant="caption" color="text.secondary">
            {t('workbench.forceTakeoverHint')}
          </Typography>
        </Box>
      )}
    </Paper>
  )
}

export default SessionBar
