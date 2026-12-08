import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, Snackbar, Typography,
} from '@mui/material'
import { useNavigate } from 'react-router-dom'
import { deviceApi, workbenchApi } from '../services/api'
import { sessionManager } from '../services/auth'
import type {
  Device, WorkbenchConfigResponse, WorkbenchFinding, WorkbenchSession,
  WorkbenchSuggestion,
} from '../types'
import { useI18n } from '../i18n'
import SessionBar from '../components/workbench/SessionBar'
import LiveConfigPanel from '../components/workbench/LiveConfigPanel'
import CommandConsole, { type FillRequest } from '../components/workbench/CommandConsole'
import FindingPanel from '../components/workbench/FindingPanel'
import RemediationCard, { type AiState } from '../components/workbench/RemediationCard'
import { parseApiError } from '../shared/apiError'
import { isExempted } from '../shared/auditFindings'

/** 单设备 AI 修复工作台：登录 → 实时配置 → 审计发现 → 命令控制台。 */
const Workbench: React.FC = () => {
  const { t } = useI18n()
  const navigate = useNavigate()

  const [devices, setDevices] = useState<Device[]>([])
  const [deviceName, setDeviceName] = useState('')
  const [session, setSession] = useState<WorkbenchSession | null>(null)
  const [metaStamp, setMetaStamp] = useState(Date.now())
  const [, setTick] = useState(0)
  const [loginLoading, setLoginLoading] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [loginErrorCode, setLoginErrorCode] = useState('')

  const [configData, setConfigData] = useState<WorkbenchConfigResponse | null>(null)
  const [configLoading, setConfigLoading] = useState(false)
  const [configError, setConfigError] = useState('')

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [focusLine, setFocusLine] = useState<number | null>(null)
  const [fillRequest, setFillRequest] = useState<FillRequest | null>(null)
  const fillId = useRef(0)
  const [aiStates, setAiStates] = useState<Record<string, AiState>>({})

  const [closeOpen, setCloseOpen] = useState(false)
  const [snack, setSnack] = useState('')
  const expiryChecked = useRef(false)
  const configRequestRef = useRef(false)

  /** 会话已失效（404/410）：清空状态并回到登录表单，避免拿着死会话卡住。 */
  const handleSessionDead = useCallback(() => {
    setSession(null); setConfigData(null); setSelectedKey(null)
    setAiStates({}); setSnack(t('workbench.sessionExpired'))
  }, [t])

  useEffect(() => {
    const saved = sessionManager.getSession()
    if (!saved) { navigate('/login'); return }
    deviceApi.list()
      .then((res) => setDevices(res.data || []))
      .catch(() => setSnack(t('workbench.refreshConfigFailed')))
  }, [navigate, t])

  // TTL 本地倒计时（服务端为权威，heartbeat/刷新后重置）
  useEffect(() => {
    const timer = window.setInterval(() => setTick((v) => v + 1), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const elapsed = Math.floor((Date.now() - metaStamp) / 1000)
  const idleRemaining = session
    ? Math.max(0, session.idle_expires_in_seconds - elapsed) : 0
  const hardRemaining = session
    ? Math.max(0, session.hard_expires_in_seconds - elapsed) : 0

  useEffect(() => {
    if (!session || idleRemaining > 0) {
      if (idleRemaining > 0) expiryChecked.current = false
      return
    }
    if (expiryChecked.current) return
    expiryChecked.current = true
    workbenchApi.status(session.session_id)
      .then((res) => { setSession(res.session); setMetaStamp(Date.now()) })
      .catch(() => handleSessionDead())
  }, [idleRemaining, session, handleSessionDead])

  const refreshConfig = useCallback(async (sid?: string) => {
    const sessionId = sid || session?.session_id
    if (!sessionId || configRequestRef.current) return
    configRequestRef.current = true
    // eslint-disable-next-line no-console
    console.info('[workbench] config request', sessionId.slice(0, 8))
    setConfigLoading(true); setConfigError('')
    try {
      const data = await workbenchApi.config(sessionId)
      setConfigData(data)
      setSession(data.session)
      setMetaStamp(Date.now())
      setAiStates({})          // 配置/规则指纹已变，旧建议不再可信
      setSelectedKey((prev) => (
        prev && data.findings.some((f) => f.key === prev) ? prev : null))
    } catch (e) {
      const info = parseApiError(e)
      // 会话不存在/已过期：直接回到登录表单，不能让页面卡在死会话上
      if (info.status === 404 || info.status === 410) {
        handleSessionDead()
      } else {
        setConfigError(info.message)
      }
    } finally {
      configRequestRef.current = false
      setConfigLoading(false)
    }
  }, [session?.session_id, handleSessionDead])

  const handleLogin = useCallback(async (payload: {
    username: string; password: string; enable_password?: string; force?: boolean
  }) => {
    if (!deviceName) return
    setLoginLoading(true); setLoginError(''); setLoginErrorCode('')
    try {
      const res = await workbenchApi.login({ device_name: deviceName, ...payload })
      const sid = res.session?.session_id
      // eslint-disable-next-line no-console
      console.info('[workbench] login ok', sid ? sid.slice(0, 8) : '(missing session_id)')
      if (!sid) {
        setLoginError('登录成功但响应缺少会话标识，请刷新页面后重试')
        return
      }
      setSession(res.session)
      setMetaStamp(Date.now())
      expiryChecked.current = false
      await refreshConfig(sid)
    } catch (e) {
      const info = parseApiError(e)
      setLoginError(info.message)
      setLoginErrorCode(info.code || '')
    } finally {
      setLoginLoading(false)
    }
  }, [deviceName, refreshConfig])

  const handleHeartbeat = useCallback(async () => {
    if (!session) return
    try {
      const res = await workbenchApi.heartbeat(session.session_id)
      setSession(res.session); setMetaStamp(Date.now())
    } catch (e) {
      const info = parseApiError(e)
      if (info.status === 404 || info.status === 410) handleSessionDead()
      else setSnack(info.message)
    }
  }, [session, handleSessionDead])

  const handleClose = useCallback(async () => {
    if (!session) return
    setCloseOpen(false)
    try {
      await workbenchApi.close(session.session_id)
    } catch { /* 幂等：已关闭也视为成功 */ }
    setSession(null); setConfigData(null); setSelectedKey(null)
    setSnack(t('workbench.disconnected'))
  }, [session, t])

  // 兜底：只要有会话但还没有配置结果/加载/错误，就补发一次配置请求。
  // 防止登录处理里的请求因页面状态竞态没有发出，页面停在空白。
  useEffect(() => {
    if (!session?.session_id || configData || configLoading || configError) return
    void refreshConfig(session.session_id)
  }, [session?.session_id, configData, configLoading, configError, refreshConfig])

  const handleLocate = useCallback((lines: number[]) => {
    if (lines?.length) setFocusLine(lines[0])
  }, [])

  const findings = useMemo(() => configData?.findings || [], [configData])

  const analyzeFinding = useCallback(async (finding: WorkbenchFinding) => {
    if (!session || !configData) return
    const key = finding.key
    setAiStates((prev) => ({ ...prev, [key]: { loading: true } }))
    try {
      const suggestion = await workbenchApi.remediation(session.session_id, {
        finding_key: key,
        config_hash: configData.config_hash,
        ruleset_hash: configData.ruleset_hash,
        exceptions_hash: configData.exceptions_hash,
      })
      setAiStates((prev) => ({ ...prev, [key]: { suggestion } }))
    } catch (e) {
      const info = parseApiError(e)
      setAiStates((prev) => ({
        ...prev,
        [key]: {
          error: info.message,
          errorCode: info.code,
          fallback: (info.fallback as WorkbenchSuggestion | undefined),
        },
      }))
      if (info.status === 404 || info.status === 410) {
        handleSessionDead()
      } else if (info.code === 'config_changed') {
        setSnack(info.message)
        void refreshConfig()
      }
    }
  }, [session, configData, refreshConfig, handleSessionDead])

  return (
    <Box sx={{ p: 2 }}>
      <Box sx={{ mb: 1 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>{t('workbench.title')}</Typography>
        <Typography variant="caption" color="text.secondary">{t('workbench.subtitle')}</Typography>
      </Box>

      <SessionBar
        devices={devices}
        deviceName={deviceName}
        onDeviceChange={setDeviceName}
        session={session}
        idleRemaining={idleRemaining}
        hardRemaining={hardRemaining}
        loginLoading={loginLoading}
        loginError={loginError}
        loginErrorCode={loginErrorCode}
        onLogin={handleLogin}
        onHeartbeat={handleHeartbeat}
        onClose={() => setCloseOpen(true)}
      />

      {(session || configData) ? (
        <Grid container spacing={2}>
          <Grid item xs={12} md={7}>
            <LiveConfigPanel
              height="72vh"
              config={configData?.config || ''}
              findings={findings}
              loading={configLoading}
              error={configError}
              analysisError={configData?.analysis_error}
              auxWarnings={configData?.aux_warnings}
              configHash={configData?.config_hash}
              fetchedAt={configData?.fetched_at}
              storedAudit={configData?.stored_audit}
              focusLine={focusLine}
              onLocateFinding={setSelectedKey}
            />
          </Grid>
          <Grid item xs={12} md={5}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, height: '72vh' }}>
              <Box sx={{ flex: 1, minHeight: 0 }}>
                <FindingPanel
                  height="100%"
                  findings={findings}
                  selectedKey={selectedKey}
                  onSelect={setSelectedKey}
                  onLocate={handleLocate}
                  renderExtra={(finding) => {
                    const exempt = isExempted(finding)
                    return (
                      <RemediationCard
                        state={aiStates[finding.key]}
                        disabled={exempt || Boolean(configData?.analysis_error)}
                        disabledReason={exempt
                          ? t('workbench.aiBlocked')
                          : configData?.analysis_error || ''}
                        platform={configData?.engine_platform
                          || String(configData?.device_info?.platform || '')}
                        onAnalyze={() => void analyzeFinding(finding)}
                        onFill={(text, mode) => setFillRequest({
                          id: ++fillId.current, text, mode,
                        })}
                        onLocate={handleLocate}
                      />
                    )
                  }}
                />
              </Box>
              <Box sx={{ flex: 1, minHeight: 0 }}>
                <CommandConsole
                  height="100%"
                  sessionId={session?.session_id || null}
                  privileged={Boolean(session?.privileged)}
                  fillRequest={fillRequest}
                  onConfigChanged={() => void refreshConfig()}
                  onSessionDead={handleSessionDead}
                />
              </Box>
            </Box>
          </Grid>
        </Grid>
      ) : (
        <Alert severity="info">{t('workbench.loginTitle')}</Alert>
      )}

      {session && (
        <Box sx={{ mt: 1 }}>
          <Button size="small" variant="outlined" onClick={() => void refreshConfig()}>
            {t('workbench.refreshConfig')}
          </Button>
        </Box>
      )}

      <Dialog open={closeOpen} onClose={() => setCloseOpen(false)}>
        <DialogTitle>
          {t('workbench.closeConfirm').replace('{device}', session?.device || '')}
        </DialogTitle>
        <DialogContent>
          {session?.config_dirty && (
            <Alert severity="warning">{t('workbench.closeDirtyWarning')}</Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCloseOpen(false)}>{t('workbench.cancel')}</Button>
          <Button color="warning" variant="contained" onClick={() => void handleClose()}>
            {t('workbench.confirm')}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={Boolean(snack)} autoHideDuration={4000}
        message={snack} onClose={() => setSnack('')} />
    </Box>
  )
}

export default Workbench
