import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import {
  Box, Container, Paper, Typography, Grid, Chip, Alert,
  Select, MenuItem, CircularProgress,
  ToggleButton, ToggleButtonGroup,
  IconButton, Snackbar, Button, Tooltip,
} from '@mui/material'
import {
  Visibility, Compare, Storage, ContentCopy, FactCheck, FileDownload, MyLocation, VerifiedUser,
  AutoAwesome,
} from '@mui/icons-material'
import { useSearchParams, useNavigate } from 'react-router-dom'
import type { AxiosResponse } from 'axios'
import { dataApi, deviceApi } from '../services/api'
import { sessionManager } from '../services/auth'

import type { Device, AuditEnvelope, AuditBriefing } from '../types'
import { auditApi } from '../services/api'
import LocationFilter from '../components/devices/LocationFilter'
import AuditExceptionDialog from '../components/AuditExceptionDialog'
import BriefingDialog from '../components/BriefingDialog'
import { useI18n } from '../i18n'
import { formatDate, formatDateTime } from '../shared/dateFormat'

/** 语义颜色常量 — 对应 MUI OLED Dark 主题 */
const DIFF_COLORS = {
  added: { bg: 'rgba(45, 212, 110, 0.15)', text: '#5CE68C', border: '#2DD46E' },
  removed: { bg: 'rgba(239, 68, 68, 0.12)', text: '#F87171', border: '#EF4444' },
  same: { text: '#94A3B8' },
  info: { text: '#F8FAFC' },
} as const

/** 审计：档位 → 配色。**刻意不用红色系**——这是"建议强度"不是"违规等级"，
 *  用红会让人读成合规清单，与"本页为建议，非强制"的定位冲突。 */
const LEVEL_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  '强烈建议': { bg: 'rgba(245,158,11,0.14)', text: '#FBBF24', border: '#F59E0B' },
  '风险提示': { bg: 'rgba(168,85,247,0.14)', text: '#C084FC', border: '#A855F7' },
  '改进建议': { bg: 'rgba(59,130,246,0.12)', text: '#60A5FA', border: '#3B82F6' },
  '可选优化': { bg: 'rgba(148,163,184,0.12)', text: '#94A3B8', border: '#64748B' },
  '需人工判断': { bg: 'rgba(45,212,110,0.10)', text: '#5CE68C', border: '#2DD46E' },
}
const levelColor = (lv: string) => LEVEL_COLORS[lv] || LEVEL_COLORS['改进建议']

/** 审计：命中「已批准例外」的条目 → 中性灰（它已不属待办，但仍要可见可追溯）。
 *  已过期的例外**不用这个色**：它已回到普通统计，只加一个橙色戳记提醒复核。 */
const EXEMPT_COLOR = { bg: 'rgba(148,163,184,0.10)', text: '#94A3B8', border: '#64748B' }
const isExempted = (f: { exempt?: { status: string } }) =>
  f.exempt?.status === 'active' || f.exempt?.status === 'expiring'
const findingColor = (f: { level: string; exempt?: { status: string } }) =>
  isExempted(f) ? EXEMPT_COLOR : levelColor(f.level)

function computeLCS(oldLines: string[], newLines: string[]): { type: 'same' | 'added' | 'removed'; text: string }[] {
  const m = oldLines.length
  const n = newLines.length
  // 构建 LCS DP 表
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1])
      }
    }
  }
  // 回溯构建 diff 序列
  const result: { type: 'same' | 'added' | 'removed'; text: string }[] = []
  let i = m, j = n
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      result.push({ type: 'same', text: oldLines[i - 1] })
      i--; j--
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      result.push({ type: 'added', text: newLines[j - 1] })
      j--
    } else {
      result.push({ type: 'removed', text: oldLines[i - 1] })
      i--
    }
  }
  return result.reverse()
}

const Viewer: React.FC = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const initialDevice = searchParams.get('device') || ''

  const [devices, setDevices] = useState<Device[]>([])
  const [selectedLocation, setSelectedLocation] = useState<string | null>(null)
  const [selectedDevice, setSelectedDevice] = useState(initialDevice)
  const [weeks, setWeeks] = useState<string[]>([])

  const [selectedWeek, setSelectedWeek] = useState('')
  const [selectedDataType, setSelectedDataType] = useState('')
  const [availableTypes, setAvailableTypes] = useState<string[]>([])
  const [collectionMeta, setCollectionMeta] = useState<Record<string, any> | null>(null)
  const [content, setContent] = useState('')
  const [copySnackOpen, setCopySnackOpen] = useState(false)

  const [viewMode, setViewMode] = useState<'single' | 'compare' | 'audit'>('single')
  const compareMode = viewMode === 'compare'
  const auditMode = viewMode === 'audit'
  const [compareWeek1, setCompareWeek1] = useState('')
  const [compareWeek2, setCompareWeek2] = useState('')
  const [compareFile, setCompareFile] = useState('')
  const [compareContent1, setCompareContent1] = useState('')
  const [compareContent2, setCompareContent2] = useState('')

  // 审计模式
  const [auditResult, setAuditResult] = useState<AuditEnvelope | null>(null)
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState('')
  const [auditLevel, setAuditLevel] = useState<string>('')     // '' = 全部档位
  const [auditSource, setAuditSource] = useState<string>('')   // '' = 全部来源
  const [auditActive, setAuditActive] = useState<string>('')   // 高亮的 rule_id
  const [auditOnlyExempt, setAuditOnlyExempt] = useState(false) // 只看已批准例外
  const [exceptionRuleId, setExceptionRuleId] = useState<string>('')  // 非空 = 打开登记例外对话框
  const [auditSnack, setAuditSnack] = useState('')
  const [briefingOpen, setBriefingOpen] = useState(false)
  const [briefingLoading, setBriefingLoading] = useState(false)
  const [briefing, setBriefing] = useState<AuditBriefing | null>(null)
  const [briefingError, setBriefingError] = useState('')

  const [loading, setLoading] = useState(false)
  const [loadingContent, setLoadingContent] = useState(false)
  const [error, setError] = useState('')

  // Compare 模式下的文件选项（仍从文件系统读取 running-config.raw）

  useEffect(() => {
    if (!sessionManager.getSession()) { navigate('/login'); return }
    deviceApi.list().then((res: AxiosResponse<Device[]>) => setDevices(res.data)).catch(() => setError(t('common.loadDeviceListFailed')))
  }, [])

  useEffect(() => {
    if (!selectedDevice) return
    setLoading(true)
    dataApi.getDeviceWeeks(selectedDevice).then((res: AxiosResponse<{ weeks: string[] }>) => {
      setWeeks(res.data?.weeks || [])
    }).catch(() => setWeeks([])).finally(() => setLoading(false))
  }, [selectedDevice])

  // 选完周 → 拉取采集元信息和可用数据类型
  useEffect(() => {
    if (viewMode !== 'single' || !selectedDevice || !selectedWeek) return
    setSelectedDataType('')
    setContent('')
    setError('')
    setLoadingContent(true)
    dataApi.getCollection(selectedDevice, selectedWeek).then((res: AxiosResponse<{
      available_types: string[]; collected_at: string; metadata: Record<string, any>
    }>) => {
      const types = res.data?.available_types || []
      setAvailableTypes(types)
      setCollectionMeta(res.data?.metadata || null)
      if (types.length > 0) {
        setSelectedDataType(types[0])
      }
    }).catch(() => setError(t('common.loadFileFailed'))).finally(() => setLoadingContent(false))
  }, [viewMode, selectedDevice, selectedWeek])

  // 选完数据类型 → 拉取原始数据
  useEffect(() => {
    if (viewMode !== 'single' || !selectedDevice || !selectedWeek || !selectedDataType) return
    setLoadingContent(true)
    setError('')
    dataApi.getRawData(selectedDevice, selectedWeek, selectedDataType).then((res: AxiosResponse<{ content: string }>) => {
      setContent(res.data?.content || '')
    }).catch(() => setError(t('common.loadFileFailed'))).finally(() => setLoadingContent(false))
  }, [viewMode, selectedDevice, selectedWeek, selectedDataType])

  useEffect(() => {
    if (!compareMode || !selectedDevice || !compareWeek1 || !compareWeek2 || !compareFile) return
    setLoadingContent(true)
    setError('')
    Promise.all([
      dataApi.getFile(selectedDevice, compareWeek1, compareFile),
      dataApi.getFile(selectedDevice, compareWeek2, compareFile),
    ]).then(([r1, r2]) => {
      setCompareContent1(r1.data?.content || '')
      setCompareContent2(r2.data?.content || '')
    }).catch(() => setError(t('common.loadCompareFailed'))).finally(() => setLoadingContent(false))
  }, [compareMode, selectedDevice, compareWeek1, compareWeek2, compareFile])

  const uniqueLocations: string[] = useMemo(() => [...new Set(devices.map(d => d.location).filter((l): l is string => !!l))].sort(), [devices])

  const filteredDevices = selectedLocation
    ? devices.filter((d) => (d.location || '').toUpperCase() === selectedLocation.toUpperCase())
    : devices

  const handleLocationChange = (v: string | null) => {
    setSelectedLocation(v)
    if (v && selectedDevice) {
      const device = devices.find(d => d.name === selectedDevice)
      if (!device || (device.location || '').toUpperCase() !== v.toUpperCase()) {
        setSelectedDevice('')
      }
    }
  }

  useEffect(() => {
    if (initialDevice && !selectedDevice && devices.length > 0) {
      const d = devices.find((x: Device) => x.name === initialDevice)
      if (d) {
        setSelectedDevice(initialDevice)
        if (d.location) setSelectedLocation(d.location.toUpperCase())
      }
    }
  }, [initialDevice, devices])

  const diffLines = useMemo(() => {
    if (!compareContent1 || !compareContent2) return null
    return computeLCS(
      compareContent2.split('\n'),
      compareContent1.split('\n'),
    )
  }, [compareContent1, compareContent2])

  // 双面板同步滚动
  const leftPanelRef = useRef<HTMLDivElement>(null)
  const rightPanelRef = useRef<HTMLDivElement>(null)
  const syncingLeft = useRef(false)
  const syncingRight = useRef(false)

  const handleLeftScroll = useCallback(() => {
    if (syncingRight.current) return
    syncingLeft.current = true
    if (rightPanelRef.current && leftPanelRef.current) {
      rightPanelRef.current.scrollTop = leftPanelRef.current.scrollTop
    }
    requestAnimationFrame(() => { syncingLeft.current = false })
  }, [])

  const handleRightScroll = useCallback(() => {
    if (syncingLeft.current) return
    syncingRight.current = true
    if (leftPanelRef.current && rightPanelRef.current) {
      leftPanelRef.current.scrollTop = rightPanelRef.current.scrollTop
    }
    requestAnimationFrame(() => { syncingRight.current = false })
  }, [])

  // ---------------------------------------------------------------- 审计模式
  //
  // 面板渲染的是**审计接口返回的 config**，不是 dataApi.getRawData 读的磁盘文件：
  // 磁盘上 running-config.raw 是 CRLF、库里全文是 LF，行号对不上；
  // 标红也只认 finding.lines 查表，**禁止拿证据文本回配置里搜**
  // （实测 35/36 台配置带行尾空格，文本匹配必然错位）。

  const runAudit = useCallback(() => {
    if (!selectedDevice) return
    setAuditLoading(true); setAuditError(''); setAuditActive('')
    auditApi.device(selectedDevice)
      .then(setAuditResult)
      .catch(() => setAuditError(t('audit.loadFailed')))
      .finally(() => setAuditLoading(false))
  }, [selectedDevice, t])

  // 审计面板永远不显示别的设备的结果（bug-300）：在审计模式下换设备 → 自动对当前设备重跑。
  // 还没有任何结果时不自动跑 —— 保留「开始审计」的显式入口（与单机模式"选完设备自动加载"一致）。
  useEffect(() => {
    if (!auditMode || !selectedDevice || !auditResult) return
    if (auditResult.device === selectedDevice) return
    runAudit()
  }, [auditMode, selectedDevice, auditResult, runAudit])

  const auditLines = useMemo(() => (auditResult?.config || '').split('\n'), [auditResult])

  const auditFindings = useMemo(
    () => (auditResult?.findings || []).map((f, i) => ({ ...f, key: `${f.rule_id}#${i}` })),
    [auditResult])

  const shownFindings = useMemo(
    () => auditFindings.filter((f) => (!auditLevel || f.level === auditLevel)
      && (!auditSource || f.source === auditSource)
      && (!auditOnlyExempt || isExempted(f))),
    [auditFindings, auditLevel, auditSource, auditOnlyExempt])

  /** 行号 → 该行上的发现。标红**只走这张表**。 */
  const lineFindings = useMemo(() => {
    const m = new Map<number, typeof auditFindings>()
    for (const f of shownFindings) {
      for (const ln of f.lines) {
        const arr = m.get(ln)
        if (arr) arr.push(f); else m.set(ln, [f])
      }
    }
    return m
  }, [shownFindings])

  const auditLineRefs = useRef<Map<number, HTMLElement>>(new Map())
  const auditCardRefs = useRef<Map<string, HTMLElement>>(new Map())
  const auditRightRef = useRef<HTMLDivElement>(null)

  // 用 scrollIntoView 而不是"行高 × 行号"：pre-wrap 下长行会视觉折行，
  // 逻辑行号与像素位置不是线性关系。
  const scrollToLine = useCallback((ln: number) => {
    auditLineRefs.current.get(ln)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [])

  const scrollToCard = useCallback((key: string) => {
    setAuditActive(key)
    auditCardRefs.current.get(key)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [])

  // AI 专家简报：把确定性结论讲成人话（prompt 里约束不得新增未列出的问题）
  const openBriefing = useCallback(async () => {
    if (!selectedDevice) return
    setBriefingOpen(true); setBriefing(null); setBriefingError('')
    setBriefingLoading(true)
    try {
      setBriefing(await auditApi.briefingDevice(selectedDevice))
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail
      setBriefingError(detail || t('briefing.failed'))
    } finally {
      setBriefingLoading(false)
    }
  }, [selectedDevice, t])

  const handleExport = useCallback(async (format: 'md' | 'json') => {
    if (!selectedDevice) return
    try {
      const blob = await auditApi.exportReport(selectedDevice, format)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `audit-${selectedDevice}.${format}`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setAuditError(t('audit.loadFailed'))
    }
  }, [selectedDevice, t])

  const sourceOptions = useMemo(
    () => [...new Set(auditFindings.map((f) => f.source))], [auditFindings])

  const toggleGroupSx = {
    '& .MuiToggleButton-root': {
      color: 'text.secondary',
      borderColor: 'divider',
      px: 2, py: 0.25, fontSize: '0.7rem', fontWeight: 600,
      textTransform: 'none', borderRadius: '6px !important',
      '&.Mui-selected': {
        color: 'primary.main',
        bgcolor: 'rgba(45,212,110,0.1)',
        borderColor: 'rgba(45,212,110,0.3)',
      },
      '&:hover': { bgcolor: 'rgba(45,212,110,0.06)' },
    },
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopySnackOpen(true)
    } catch {
      // 降级方案
      const ta = document.createElement('textarea')
      ta.value = content
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      setCopySnackOpen(true)
    }
  }

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      {/* 顶部标题栏 */}
      <Paper sx={{ p: 3, mb: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Box>
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              <span style={{ color: '#2DD46E' }}>{t('viewer.title')}</span>
            </Typography>
            <Typography variant="subtitle2" color="text.secondary">
              {t('viewer.description')}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <ToggleButtonGroup value={viewMode} exclusive size="small"
              onChange={(_, v) => { if (v) { setViewMode(v); setError(''); setAuditError('') } }}
              sx={toggleGroupSx}>
              <ToggleButton value="single"><Visibility sx={{ fontSize: 16, mr: 0.5 }} />Single</ToggleButton>
              <ToggleButton value="compare"><Compare sx={{ fontSize: 16, mr: 0.5 }} />Compare</ToggleButton>
              <ToggleButton value="audit"><FactCheck sx={{ fontSize: 16, mr: 0.5 }} />{t('audit.mode')}</ToggleButton>
            </ToggleButtonGroup>
          </Box>
        </Box>
      </Paper>

      {/* 筛选面板 */}
      <Paper sx={{ p: 2, mb: 3 }}>
        <LocationFilter selectedLocation={selectedLocation} onChange={handleLocationChange} locations={uniqueLocations} />

        <Box sx={{ mt: 2, display: 'flex', gap: 2, alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('viewer.deviceLabel')}</Typography>
          <Select value={selectedDevice} onChange={(e) => setSelectedDevice(e.target.value)} displayEmpty size="small" sx={{ minWidth: 240 }}>
            <MenuItem value="" disabled><em>{t('viewer.selectDevice')}</em></MenuItem>
            {filteredDevices.map((d: Device) => (
              <MenuItem key={d.name} value={d.name}>{d.name} ({d.ip})</MenuItem>
            ))}
          </Select>
        </Box>
      </Paper>

      {/* 内容区域 */}
      {!selectedDevice && (
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <Storage sx={{ fontSize: 48, color: 'text.disabled', mb: 2 }} />
          <Typography color="text.secondary">{t('viewer.selectHint')}</Typography>
        </Paper>
      )}

      {loading && (
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <CircularProgress />
        </Paper>
      )}

      {selectedDevice && !loading && viewMode === 'single' && (
        <Paper sx={{ p: 2, mb: 3 }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 2, textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}>
            {t('viewer.configHistory')} ({selectedDevice})
          </Typography>
          <Grid container spacing={2} alignItems="center">
            <Grid item xs={12} sm={2}>
              <Select value={selectedWeek} onChange={(e) => { setSelectedWeek(e.target.value); }} displayEmpty fullWidth size="small">
                <MenuItem value="" disabled><em>{t('viewer.selectWeek')}</em></MenuItem>
                {weeks.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
              </Select>
            </Grid>

            {/* 数据类型按钮组 — 动态显示 */}
            {availableTypes.length > 0 && (
              <Grid item>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('viewer.dataTypeLabel')}:</Typography>
                  <ToggleButtonGroup value={selectedDataType} exclusive size="small"
                    onChange={(_, v) => { if (v) setSelectedDataType(v); }}
                    sx={toggleGroupSx}>
                    {availableTypes.map((dt) => (
                      <ToggleButton key={dt} value={dt}>
                        {t(`viewer.dataTypes.${dt}` as any, dt)}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </Box>
              </Grid>
            )}
          </Grid>

          {/* 元信息 */}
          {collectionMeta && (
            <Box sx={{ mt: 1.5, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              {collectionMeta.software_version && (
                <Chip label={`${t('viewer.version')}: ${collectionMeta.software_version}`} size="small"
                  sx={{ bgcolor: 'rgba(59,130,246,0.1)', color: 'info.main', height: 20, fontSize: '0.65rem' }} />
              )}
              {collectionMeta.model && (
                <Chip label={collectionMeta.model} size="small"
                  sx={{ bgcolor: 'rgba(45,212,110,0.1)', color: 'success.main', height: 20, fontSize: '0.65rem' }} />
              )}
              {collectionMeta.running_config_lines > 0 && (
                <Chip label={`${collectionMeta.running_config_lines} ${t('viewer.lines')}`} size="small"
                  sx={{ bgcolor: 'rgba(245,158,11,0.1)', color: 'warning.main', height: 20, fontSize: '0.65rem' }} />
              )}
            </Box>
          )}

          {loadingContent && <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress /></Box>}
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

          {!loadingContent && content && (
            <Box sx={{ mt: 2 }}>
              <Paper sx={{ p: 2, bgcolor: 'background.default', border: '1px solid', borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5, pb: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem' }}>
                    {t(`viewer.dataTypes.${selectedDataType}` as any, selectedDataType)}
                  </Typography>
                  <IconButton size="small" onClick={handleCopy} title={t('viewer.copyButton')} aria-label={t('viewer.copyButton')}
                    sx={{ color: 'text.secondary', '&:hover': { color: 'primary.main' } }}>
                    <ContentCopy sx={{ fontSize: 16 }} />
                  </IconButton>
                </Box>
                <pre style={{ whiteSpace: 'pre-wrap', fontFamily: '"Fira Code","Fira Code",monospace', margin: 0, fontSize: '0.75rem', color: '#F8FAFC', lineHeight: 1.6, maxHeight: '65vh', overflow: 'auto' }}>{content}</pre>
              </Paper>
            </Box>
          )}

          <Snackbar open={copySnackOpen} autoHideDuration={2000} onClose={() => setCopySnackOpen(false)}
            message={t('viewer.copied')} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
        </Paper>
      )}

      {/* 对比模式 */}
      {selectedDevice && !loading && compareMode && (
        <Paper sx={{ p: 2, mb: 3 }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 2, textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}>
            {t('viewer.configCompare')} ({selectedDevice})
          </Typography>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="info.main" sx={{ mb: 0.5, display: 'block' }}>{t('viewer.newerVersion')} ({t('viewer.previous')})</Typography>
              <Select value={compareWeek1} onChange={(e) => setCompareWeek1(e.target.value)} displayEmpty fullWidth size="small">
                <MenuItem value="" disabled><em>{t('viewer.selectWeek')}</em></MenuItem>
                {weeks.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
              </Select>
            </Grid>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="warning.main" sx={{ mb: 0.5, display: 'block' }}>{t('viewer.olderVersion')} ({t('viewer.next')})</Typography>
              <Select value={compareWeek2} onChange={(e) => setCompareWeek2(e.target.value)} displayEmpty fullWidth size="small">
                <MenuItem value="" disabled><em>{t('viewer.selectWeek')}</em></MenuItem>
                {weeks.map((w) => <MenuItem key={w} value={w}>{w}</MenuItem>)}
              </Select>
            </Grid>
            <Grid item xs={12} sm={3}>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>{t('viewer.fileLabel')}</Typography>
              <Select value={compareFile} onChange={(e) => setCompareFile(e.target.value)} displayEmpty fullWidth size="small">
                <MenuItem value="" disabled><em>{t('viewer.selectFile')}</em></MenuItem>
                <MenuItem value="running-config.raw">running-config.raw</MenuItem>
              </Select>
            </Grid>
          </Grid>

          {loadingContent && <Box sx={{ textAlign: 'center', py: 3 }}><CircularProgress /></Box>}
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

          {!loadingContent && compareContent1 && compareContent2 && (
            <Grid container spacing={2}>
              <Grid item xs={6}>
                <Paper sx={{ p: 2, bgcolor: 'background.default', border: '1px solid', borderColor: 'rgba(59,130,246,0.3)', borderRadius: 1, height: '70vh', overflow: 'auto' }} ref={leftPanelRef} onScroll={handleLeftScroll}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, pb: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
                    <Chip label={`${compareWeek1}`} size="small" sx={{ bgcolor: 'rgba(59,130,246,0.1)', color: 'info.main', height: 18, fontSize: '0.65rem' }} />
                    <Typography variant="caption" color="text.secondary">{t('viewer.newerVersion')}</Typography>
                  </Box>
                  <pre style={{ whiteSpace: 'pre-wrap', fontFamily: '"Fira Code","Fira Code",monospace', margin: 0, fontSize: '0.7rem', lineHeight: 1.6 }}>
                    {diffLines
                      ? diffLines.map((item, i) => (
                          <div
                            key={i}
                            style={{
                              backgroundColor: item.type === 'added' ? DIFF_COLORS.added.bg : item.type === 'removed' ? 'transparent' : 'transparent',
                              color: item.type === 'added' ? DIFF_COLORS.added.text : item.type === 'removed' ? DIFF_COLORS.removed.text : DIFF_COLORS.info.text,
                              opacity: item.type === 'removed' ? 0.4 : 1,
                              paddingLeft: 16,
                              borderLeft: item.type === 'added' ? `3px solid ${DIFF_COLORS.added.border}` : item.type === 'removed' ? `3px solid ${DIFF_COLORS.removed.border}` : '3px solid transparent',
                              minHeight: '1.6em',
                            }}
                          >
                            {item.type === 'added' && '+ '}{item.type === 'removed' && '- '}{item.text}
                          </div>
                        ))
                      : compareContent1.split('\n').map((line, i) => <div key={i} style={{ color: DIFF_COLORS.info.text }}>{line}</div>)
                    }
                  </pre>
                </Paper>
              </Grid>
              <Grid item xs={6}>
                <Paper sx={{ p: 2, bgcolor: 'background.default', border: '1px solid', borderColor: 'rgba(245,158,11,0.2)', borderRadius: 1, height: '70vh', overflow: 'auto' }} ref={rightPanelRef} onScroll={handleRightScroll}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5, pb: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
                    <Chip label={`${compareWeek2}`} size="small" sx={{ bgcolor: 'rgba(245,158,11,0.1)', color: 'warning.main', height: 18, fontSize: '0.65rem' }} />
                    <Typography variant="caption" color="text.secondary">{t('viewer.olderVersion')}</Typography>
                  </Box>
                  <pre style={{ whiteSpace: 'pre-wrap', fontFamily: '"Fira Code","Fira Code",monospace', margin: 0, fontSize: '0.7rem', lineHeight: 1.6 }}>
                    {diffLines
                      ? diffLines.map((item, i) => (
                          <div
                            key={i}
                            style={{
                              backgroundColor: item.type === 'removed' ? DIFF_COLORS.removed.bg : item.type === 'added' ? 'transparent' : 'transparent',
                              color: item.type === 'removed' ? DIFF_COLORS.removed.text : item.type === 'added' ? DIFF_COLORS.added.text : DIFF_COLORS.same.text,
                              opacity: item.type === 'added' ? 0.4 : 1,
                              paddingLeft: 16,
                              borderLeft: item.type === 'removed' ? `3px solid ${DIFF_COLORS.removed.border}` : item.type === 'added' ? `3px solid ${DIFF_COLORS.added.border}` : '3px solid transparent',
                              minHeight: '1.6em',
                            }}
                          >
                            {item.type === 'added' && '+ '}{item.type === 'removed' && '- '}{item.text}
                          </div>
                        ))
                      : compareContent2.split('\n').map((line, i) => <div key={i} style={{ color: DIFF_COLORS.same.text }}>{line}</div>)
                    }
                  </pre>
                </Paper>
              </Grid>
            </Grid>
          )}
        </Paper>
      )}
      {/* 审计模式 —— 左侧配置标红、右侧建议卡片，双向定位 */}
      {selectedDevice && !loading && auditMode && (
        <Paper sx={{ p: 2, mb: 3 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2, flexWrap: 'wrap', gap: 1 }}>
            <Box>
              <Typography variant="subtitle2" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}>
                {t('audit.title')} ({selectedDevice})
              </Typography>
              {auditResult?.usable && (
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.5 }}>
                  <Chip size="small" label={`${t('audit.configHash')}: ${auditResult.config_hash}`}
                    sx={{ height: 18, fontSize: '0.6rem', bgcolor: 'rgba(59,130,246,0.1)', color: 'info.main' }} />
                  <Chip size="small" label={`${t('audit.rulesetHash')}: ${auditResult.ruleset_hash}`}
                    sx={{ height: 18, fontSize: '0.6rem', bgcolor: 'rgba(148,163,184,0.1)', color: 'text.secondary' }} />
                  <Chip size="small" label={t('audit.lineCount').replace('{n}', String(auditLines.length))}
                    sx={{ height: 18, fontSize: '0.6rem', bgcolor: 'rgba(148,163,184,0.1)', color: 'text.secondary' }} />
                  {auditResult.collected_at && (
                    <Chip size="small" label={`${auditResult.week} · ${formatDateTime(auditResult.collected_at)}`}
                      sx={{ height: 18, fontSize: '0.6rem', bgcolor: 'rgba(148,163,184,0.1)', color: 'text.secondary' }} />
                  )}
                </Box>
              )}
            </Box>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Chip size="small" label={t('audit.notice')}
                sx={{ height: 20, fontSize: '0.62rem', bgcolor: 'rgba(45,212,110,0.1)', color: 'primary.main' }} />
              <Button size="small" variant="outlined" startIcon={<FactCheck sx={{ fontSize: 16 }} />}
                onClick={runAudit} disabled={auditLoading}>
                {auditLoading ? t('audit.running') : t('audit.run')}
              </Button>
              {auditResult?.usable && (
                <>
                  <Button size="small" startIcon={<AutoAwesome sx={{ fontSize: 16 }} />}
                    onClick={openBriefing} disabled={briefingLoading}>
                    {t('briefing.generate')}
                  </Button>
                  <Button size="small" startIcon={<FileDownload sx={{ fontSize: 16 }} />}
                    onClick={() => handleExport('md')}>{t('audit.exportMd')}</Button>
                  <Button size="small" onClick={() => handleExport('json')}>JSON</Button>
                </>
              )}
            </Box>
          </Box>

          {auditError && <Alert severity="warning" sx={{ mb: 2 }}>{auditError}</Alert>}
          {auditLoading && <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress /></Box>}

          {!auditResult && !auditLoading && (
            <Box sx={{ textAlign: 'center', py: 5 }}>
              <FactCheck sx={{ fontSize: 48, color: 'text.disabled', mb: 2 }} />
              <Typography color="text.secondary">{t('audit.selectHint')}</Typography>
            </Box>
          )}

          {/* 配置不可用（采集失败/全文已清理/从未采集）——不是错误，要把原因说清楚 */}
          {auditResult && !auditResult.usable && (
            <Alert severity="info" sx={{ mt: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('audit.notUsable')}</Typography>
              <Typography variant="caption">{auditResult.reason}</Typography>
            </Alert>
          )}

          {auditResult?.usable && (
            <>
              {/* 档位统计（可点击筛选）+ 来源筛选 */}
              <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center', mb: 1.5, flexWrap: 'wrap' }}>
                {Object.entries(auditResult.counts).filter(([, v]) => v > 0).map(([lv, v]) => {
                  const c = levelColor(lv)
                  const on = auditLevel === lv
                  return (
                    <Chip key={lv} size="small" clickable
                      onClick={() => setAuditLevel(on ? '' : lv)}
                      label={`${lv} ${v}`}
                      sx={{ height: 22, fontSize: '0.65rem', bgcolor: c.bg, color: c.text,
                            border: on ? `1px solid ${c.border}` : '1px solid transparent' }} />
                  )
                })}
                {auditLevel && (
                  <Button size="small" sx={{ fontSize: '0.65rem', minWidth: 0 }}
                    onClick={() => setAuditLevel('')}>{t('audit.all')}</Button>
                )}
                {(auditResult.exempt_count > 0 || auditOnlyExempt) && (
                  <Tooltip title={t('audit.onlyExempt')}>
                    <Chip size="small" clickable
                      onClick={() => setAuditOnlyExempt(!auditOnlyExempt)}
                      label={t('audit.exemptCount').replace('{n}', String(auditResult.exempt_count))}
                      sx={{ height: 22, fontSize: '0.65rem', bgcolor: EXEMPT_COLOR.bg, color: EXEMPT_COLOR.text,
                            border: auditOnlyExempt ? `1px solid ${EXEMPT_COLOR.border}` : '1px solid transparent' }} />
                  </Tooltip>
                )}
                <Box sx={{ flex: 1 }} />
                <Select value={auditSource} onChange={(e) => setAuditSource(e.target.value)} size="small"
                  displayEmpty sx={{ minWidth: 150, '& .MuiSelect-select': { py: 0.5, fontSize: '0.72rem' } }}>
                  <MenuItem value="" sx={{ fontSize: '0.72rem' }}>{t('audit.filterSource')}：{t('audit.all')}</MenuItem>
                  {sourceOptions.map((s) => <MenuItem key={s} value={s} sx={{ fontSize: '0.72rem' }}>{s}</MenuItem>)}
                </Select>
              </Box>

              <Grid container spacing={2}>
                {/* 左：配置原文（渲染审计接口返回的这一份），问题行按行号标红 */}
                <Grid item xs={12} md={7}>
                  <Paper sx={{ height: '72vh', overflow: 'auto', bgcolor: 'background.default',
                               border: '1px solid', borderColor: 'divider', p: 1 }}>
                    <Box sx={{ fontFamily: '"Fira Code", monospace', fontSize: '0.72rem', lineHeight: 1.6 }}>
                      {auditLines.map((line, i) => {
                        const ln = i + 1
                        const fs = lineFindings.get(ln)
                        const c = fs ? findingColor(fs[0]) : null
                        return (
                          <div key={ln} data-line={ln}
                            ref={(el) => { if (el) auditLineRefs.current.set(ln, el); else auditLineRefs.current.delete(ln) }}
                            onClick={() => { if (fs) scrollToCard(fs[0].key) }}
                            title={fs ? fs.map((f) => f.title).join('\n') : undefined}
                            style={{
                              display: 'flex', gap: 8, minHeight: '1.6em',
                              background: c?.bg,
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
                  </Paper>
                </Grid>

                {/* 右：建议卡片 */}
                <Grid item xs={12} md={5}>
                  <Paper ref={auditRightRef} sx={{ height: '72vh', overflow: 'auto', p: 1 }}>
                    {shownFindings.length === 0 ? (
                      <Typography variant="body2" color="text.secondary" sx={{ p: 3, textAlign: 'center' }}>
                        {t('audit.noFindings')}
                      </Typography>
                    ) : shownFindings.map((f) => {
                      const c = findingColor(f)
                      return (
                        <Box key={f.key}
                          ref={(el) => { const n = el as HTMLElement | null; if (n) auditCardRefs.current.set(f.key, n); else auditCardRefs.current.delete(f.key) }}
                          onClick={() => { if (f.locatable) scrollToLine(f.lines[0]) }}
                          sx={{ p: 1.5, mb: 1, borderRadius: 1,
                                bgcolor: auditActive === f.key ? 'rgba(45,212,110,0.07)' : 'rgba(148,163,184,0.04)',
                                borderLeft: `3px solid ${c.border}`,
                                cursor: f.locatable ? 'pointer' : 'default' }}>
                          <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', mb: 0.5, flexWrap: 'wrap' }}>
                            <Chip size="small" label={f.level}
                              sx={{ height: 18, fontSize: '0.6rem', bgcolor: c.bg, color: c.text }} />
                            {isExempted(f) && (
                              <Tooltip title={t('audit.exemptHint')}>
                                <Chip size="small" label={t('audit.exempt')}
                                  sx={{ height: 18, fontSize: '0.6rem', bgcolor: EXEMPT_COLOR.bg, color: EXEMPT_COLOR.text }} />
                              </Tooltip>
                            )}
                            {f.exempt?.status === 'expired' && (
                              <Tooltip title={t('audit.exemptExpiredHint')}>
                                <Chip size="small" label={t('audit.exemptExpired')}
                                  sx={{ height: 18, fontSize: '0.6rem', bgcolor: 'rgba(245,158,11,0.28)', color: '#FB923C' }} />
                              </Tooltip>
                            )}
                            <Chip size="small" label={f.source} variant="outlined"
                              sx={{ height: 18, fontSize: '0.6rem', color: 'text.secondary', borderColor: 'divider' }} />
                            <Typography variant="caption" sx={{ color: 'text.secondary', fontFamily: '"Fira Code", monospace', fontSize: '0.6rem' }}>
                              {f.rule_id}
                            </Typography>
                            {f.locatable ? (
                              <Tooltip title={t('audit.locateHint')}>
                                <MyLocation sx={{ fontSize: 13, color: 'text.disabled', ml: 'auto' }} />
                              </Tooltip>
                            ) : (
                              <Tooltip title={t('audit.noLine')}>
                                <Typography variant="caption" sx={{ color: 'text.secondary', ml: 'auto', fontSize: '0.58rem' }}>
                                  —
                                </Typography>
                              </Tooltip>
                            )}
                          </Box>

                          <Typography variant="body2" sx={{ fontWeight: 600, fontSize: '0.78rem', mb: 0.5 }}>
                            {f.title}
                          </Typography>
                          {f.exempt && (
                            <Box sx={{ mt: 0.5, mb: 0.5, p: 0.75, borderRadius: 1,
                                       bgcolor: EXEMPT_COLOR.bg, border: '1px solid', borderColor: 'divider' }}>
                              <Typography variant="caption"
                                sx={{ display: 'block', color: EXEMPT_COLOR.text, fontSize: '0.62rem' }}>
                                <b>{f.exempt.exception_id}</b> · {f.exempt.approved_by}
                                {` · ${t('exceptions.expiresAt')} ${formatDate(f.exempt.expires_at)}`}
                              </Typography>
                              <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontSize: '0.62rem' }}>
                                {f.exempt.reason}
                              </Typography>
                              {f.exempt.compensating_control && (
                                <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', fontSize: '0.6rem' }}>
                                  {t('exceptions.compensating')}：{f.exempt.compensating_control}
                                </Typography>
                              )}
                            </Box>
                          )}
                          {f.detail && (
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                              {f.detail}
                            </Typography>
                          )}
                          {f.current && (
                            <pre style={{ margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(2,6,23,0.6)',
                                          fontFamily: '"Fira Code", monospace', fontSize: '0.66rem',
                                          whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#94A3B8' }}>{f.current}</pre>
                          )}
                          {f.fix && (
                            <pre style={{ margin: '4px 0', padding: 6, borderRadius: 4, background: 'rgba(45,212,110,0.06)',
                                          fontFamily: '"Fira Code", monospace', fontSize: '0.66rem',
                                          whiteSpace: 'pre-wrap', wordBreak: 'break-all', color: '#5CE68C' }}>{f.fix.trimEnd()}</pre>
                          )}
                          {f.why && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.5 }}>
                              <b style={{ color: '#94A3B8' }}>{t('audit.why')}：</b>{f.why}
                            </Typography>
                          )}
                          {f.note && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'warning.main', mt: 0.5 }}>
                              <b>{t('audit.note')}：</b>{f.note}
                            </Typography>
                          )}
                          {f.controls && f.controls.length > 0 && (
                            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.5, fontSize: '0.6rem' }}>
                              {t('audit.controls')}：{f.controls.join(', ')}
                            </Typography>
                          )}
                          {!f.exempt && (
                            <Button size="small" startIcon={<VerifiedUser sx={{ fontSize: 13 }} />}
                              onClick={(ev) => { ev.stopPropagation(); setExceptionRuleId(f.rule_id) }}
                              sx={{ fontSize: '0.6rem', minWidth: 0, mt: 0.5, color: 'text.secondary' }}>
                              {t('audit.registerException')}
                            </Button>
                          )}
                        </Box>
                      )
                    })}
                  </Paper>
                </Grid>
              </Grid>

              {/* 登记例外：从某条建议出发，预填规则 + 本设备 */}
              <AuditExceptionDialog open={!!exceptionRuleId}
                onClose={() => setExceptionRuleId('')}
                defaultRuleId={exceptionRuleId}
                defaultScopeType="device"
                defaultScopeValue={selectedDevice}
                onSaved={(created) => {
                  setExceptionRuleId('')
                  setAuditSnack(t('exceptions.created').replace('{id}', created.id))
                  runAudit()          // 重新审计：该条立即转入「已批准例外」
                }} />
              <Snackbar open={!!auditSnack} autoHideDuration={3000} onClose={() => setAuditSnack('')}
                message={auditSnack} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />

              <BriefingDialog open={briefingOpen} onClose={() => setBriefingOpen(false)}
                loading={briefingLoading} error={briefingError} briefing={briefing}
                title={`${t('briefing.title')} —— ${selectedDevice || ''}`} />
            </>
          )}
        </Paper>
      )}
    </Container>
  )
}

export default Viewer
