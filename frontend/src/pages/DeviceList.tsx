import React, { useState, useEffect, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Container,
  Paper,
  Typography,
  Button,
  Dialog,
  LinearProgress,
  Alert,
  ToggleButton,
  ToggleButtonGroup,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  IconButton,
} from '@mui/material'
import { Add, Storage, NetworkWifi, CloudUpload, Delete } from '@mui/icons-material'
import { deviceApi, collectorApi } from '../services/api'
import { sessionManager } from '../services/auth'
import DeviceForm from './DeviceForm'
import type { Device, OfflineDevice, BatchItemStatus, CollectResult } from '../types'
import {
  decideInitialWave,
  hasThreeConsecutivePingFailures,
  normalizeConcurrency,
  retryConcurrency,
  retryWorthyNames,
  shouldArmPingBreaker,
  type CollectOutcome,
} from './batchPolicy'
import { useI18n } from '../i18n'
import { regularTableSx } from '../shared/tableDensity'
import { formatDateTime } from '../shared/dateFormat'
import LocationFilter from '../components/devices/LocationFilter'
import CollectionProgress from '../components/devices/CollectionProgress'
import BatchCollectionPanel from '../components/devices/BatchCollectionPanel'
import DeviceCardGrid from '../components/devices/DeviceCardGrid'
import DeviceTable from '../components/devices/DeviceTable'
import CollectResultDialog from '../components/devices/CollectResultDialog'
import DeleteConfirmDialog from '../components/devices/DeleteConfirmDialog'
import ImportDialog from '../components/devices/ImportDialog'

const DeviceList: React.FC = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [devices, setDevices] = useState<Device[]>([])
  const [loading, setLoading] = useState(true)
  const [openDialog, setOpenDialog] = useState(false)
  const [openEditDialog, setOpenEditDialog] = useState(false)
  const [editingDevice, setEditingDevice] = useState<string | null>(null)
  const [openConfirm, setOpenConfirm] = useState(false)
  const [openCollect, setOpenCollect] = useState(false)
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null)
  const [collecting, setCollecting] = useState(false)
  const [collectError, setCollectError] = useState('')
  const [collectResult, setCollectResult] = useState<CollectResult | null>(null)
  const [collectPhase, setCollectPhase] = useState<'ping' | 'collect' | null>(null)
  const [collectKey, setCollectKey] = useState(0)
  const [selectedLocation, setSelectedLocation] = useState<string | null>(null)
  const [selectedDevices, setSelectedDevices] = useState<Set<string>>(new Set())
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchStatus, setBatchStatus] = useState<Record<string, BatchItemStatus>>({})
  const [batchStopReason, setBatchStopReason] = useState<'network' | 'auth' | 'disk' | null>(null)
  const [batchRetryNotice, setBatchRetryNotice] = useState('')
  const [batchSummary, setBatchSummary] = useState('')
  const [sortField, setSortField] = useState<string>('name')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [openImport, setOpenImport] = useState(false)
  // 视图切换：设备清单 / 离线设备
  const [viewMode, setViewMode] = useState<'devices' | 'offline'>('devices')
  const [offlineDevices, setOfflineDevices] = useState<OfflineDevice[]>([])
  const [offlineLoading, setOfflineLoading] = useState(false)
  // 待删除的离线档案；非 null 即弹确认框
  const [offlineToDelete, setOfflineToDelete] = useState<OfflineDevice | null>(null)
  const [batchConcurrency, setBatchConcurrency] = useState(5)
  const [batchConcurrencySaving, setBatchConcurrencySaving] = useState(false)

  useEffect(() => {
    collectorApi.getSettings()
      .then((settings) => setBatchConcurrency(normalizeConcurrency(settings.max_parallel)))
      .catch((err) => console.warn('读取采集并发配置失败，使用默认 5', err))
  }, [])

  useEffect(() => {
    loadDevices()
  }, [])

  // 位置切换时清除所有选中状态和批量结果，避免跨 location 的数据污染
  useEffect(() => {
    setSelectedDevices(new Set())
    setBatchStatus({})
    setBatchRunning(false)
  }, [selectedLocation])

  const loadDevices = async () => {
    try {
      const response = await deviceApi.list()
      setDevices(response.data)
    } catch (error: unknown) {
      console.error('加载设备失败:', error instanceof Error ? error.message : error)
    } finally {
      setLoading(false)
    }
  }

  // 离线设备：超过 30 天未见的物理设备档案（拆机搬运/长期闲置）
  const loadOfflineDevices = async () => {
    setOfflineLoading(true)
    try {
      const response = await deviceApi.listOffline(30)
      setOfflineDevices(response.data)
    } catch (error: unknown) {
      console.error('加载离线设备失败:', error instanceof Error ? error.message : error)
    } finally {
      setOfflineLoading(false)
    }
  }

  const handleViewModeChange = (_: React.MouseEvent<HTMLElement>, mode: 'devices' | 'offline' | null) => {
    if (!mode) return
    setViewMode(mode)
    if (mode === 'offline') loadOfflineDevices()
  }

  const handleConfirmOfflineDelete = async () => {
    if (!offlineToDelete) return
    try {
      await deviceApi.deleteOffline(offlineToDelete.serial_number)
      setOfflineDevices(prev => prev.filter(d => d.serial_number !== offlineToDelete.serial_number))
      setOfflineToDelete(null)
    } catch (error: unknown) {
      alert(error instanceof Error ? error.message : t('devices.deleteFailed'))
    }
  }

  const handleOpenDialog = () => setOpenDialog(true)
  const handleCloseDialog = () => setOpenDialog(false)

  const handleSaveDevice = async () => {
    handleCloseDialog()
    await loadDevices()
  }

  const handleEdit = (device: Device) => {
    setEditingDevice(device.name)
    setOpenEditDialog(true)
  }

  const handleCloseEditDialog = () => {
    setOpenEditDialog(false)
    setEditingDevice(null)
  }

  const handleSaveEdit = async () => {
    handleCloseEditDialog()
    await loadDevices()
  }

  const handleDelete = (device: Device) => {
    setSelectedDevice(device)
    setOpenConfirm(true)
  }

  const handleConfirmDelete = async () => {
    try {
      if (!selectedDevice) return
      await deviceApi.delete(selectedDevice.name)
      loadDevices()
      setOpenConfirm(false)
    } catch (error: unknown) {
      alert(error instanceof Error ? error.message : t('common.deleteFailed'))
    }
  }

  const handleCollect = async (device: Device) => {
    const session = sessionManager.getSession()
    if (!session) {
      alert(t('common.pleaseLogin'))
      navigate('/login')
      return
    }

    setSelectedDevice(device)
    setCollecting(true)
    setCollectPhase('collect')
    setCollectError('')
    setCollectKey(k => k + 1)

    try {
      // Ping 预检：不可达设备提前拒绝，避免等待 SSH 超时
      const pingResult = await collectorApi.ping(device.name)
      if (!pingResult.reachable) {
        setCollectError(pingResult.detail || t('devices.pinging'))
        return
      }

      const data = await collectorApi.collect(device.name, session.username, session.password)
      setCollectResult(data.result)
      setOpenCollect(true)
      await loadDevices()
    } catch (error: unknown) {
      setCollectError(error instanceof Error ? error.message : t('common.collectFailed'))
    } finally {
      setCollecting(false)
      setCollectPhase(null)
    }
  }

  const handleSelectAll = (checked: boolean) => {
    const visibleNames = sortedDevices.map((d) => d.name)
    const next = new Set(selectedDevices)
    if (checked) {
      visibleNames.forEach((n) => next.add(n))
    } else {
      visibleNames.forEach((n) => next.delete(n))
    }
    setSelectedDevices(next)
  }

  const handleSelectOne = (name: string, checked: boolean) => {
    const next = new Set(selectedDevices)
    if (checked) {
      next.add(name)
    } else {
      next.delete(name)
    }
    setSelectedDevices(next)
  }

  const handleBatchConcurrencyChange = async (value: number) => {
    const next = normalizeConcurrency(value)
    const prev = batchConcurrency
    if (next === prev) return
    setBatchConcurrency(next)
    setBatchConcurrencySaving(true)
    try {
      const saved = await collectorApi.updateSettings(next)
      setBatchConcurrency(normalizeConcurrency(saved.max_parallel))
    } catch (error) {
      setBatchConcurrency(prev)
      alert(error instanceof Error ? error.message : t('devices.batchConcurrencySaveFailed'))
    } finally {
      setBatchConcurrencySaving(false)
    }
  }

  const handleBatchCollect = async () => {
    const session = sessionManager.getSession()
    if (!session) { alert(t('common.pleaseLogin')); navigate('/login'); return }

    const deviceNames = Array.from(selectedDevices)
    if (deviceNames.length === 0) { alert(t('common.pleaseSelectDevice')); return }

    setBatchRunning(true)
    setBatchStopReason(null)
    setBatchRetryNotice('')
    setBatchSummary('')

    const initial: Record<string, BatchItemStatus> = {}
    deviceNames.forEach((n) => { initial[n] = { status: 'pending' } })
    setBatchStatus(initial)

    // 并发以页面选择为准；开跑前再读一次 settings.yaml，兼容外部修改
    let maxConcurrent = normalizeConcurrency(batchConcurrency)
    try {
      const settings = await collectorApi.getSettings()
      maxConcurrent = normalizeConcurrency(settings.max_parallel)
      setBatchConcurrency(maxConcurrent)
    } catch (e) {
      console.warn('读取采集并发配置失败，使用页面选择值', e)
    }
    const allResults: CollectOutcome[] = []

    /** 单个设备的完整收集流程（Ping → Collect）。position < 0 / skipPing 表示第二轮重试。 */
    const worker = async (
      deviceName: string,
      position: number,
      skipPing = false,
      retryRound = false,
    ): Promise<CollectOutcome> => {
      if (!skipPing) {
        // Ping 预检
        setBatchStatus(prev => ({
          ...prev,
          [deviceName]: {
            ...prev[deviceName], status: 'pinging',
            progress: 0, cmdDone: 0, step: '',
          },
        }))
        try {
          const pingResult = await collectorApi.ping(deviceName)
          if (!pingResult.reachable) {
            setBatchStatus(prev => ({
              ...prev,
              [deviceName]: {
                status: 'failed', error: pingResult.detail,
                progress: 100, step: 'failed',
              },
            }))
            return {
              position, name: deviceName, pingOk: false, authFailed: false,
              status: 'failed', errorCode: 'unreachable',
            }
          }
        } catch {
          setBatchStatus(prev => ({
            ...prev,
            [deviceName]: {
              status: 'failed', error: t('devices.pinging'),
              progress: 100, step: 'failed',
            },
          }))
          return {
            position, name: deviceName, pingOk: false, authFailed: false,
            status: 'failed', errorCode: 'ping_error',
          }
        }
      }

      // SSH 收集
      setBatchStatus(prev => ({
        ...prev,
        [deviceName]: {
          ...prev[deviceName], status: 'collecting',
          progress: 0, cmdDone: 0, step: '',
        },
      }))
      try {
        // 首轮前端已 Ping 成功 → 让后端跳过重复 Ping；
        // 第二轮前端跳过了 Ping（skipPing=true）→ 后端仍需 Ping 兜底。
        // 使用流式收集：进度与结果共用一条连接，避免 6 并发挤掉进度轮询。
        const data = await collectorApi.collectStream(
          deviceName, session.username, session.password,
          {
            ...(retryRound ? { retryRound: true, loginRetries: 5 } : {}),
            skipPing: !skipPing,
            onProgress: (p) => {
              setBatchStatus(prev => {
                const cur = prev[deviceName]
                if (!cur || cur.status === 'success' || cur.status === 'partial' || cur.status === 'failed') {
                  return prev
                }
                return {
                  ...prev,
                  [deviceName]: {
                    ...cur,
                    status: 'collecting',
                    progress: p.progress ?? 0,
                    cmdDone: p.cmd_done ?? 0,
                    totalCmds: p.total_cmds ?? 0,
                    step: p.step || cur.step,
                  },
                }
              })
            },
          },
        )
        const collected = data.result as CollectResult
        const itemStatus = collected?.status === 'partial' ? 'partial' : 'success'
        setBatchStatus(prev => {
          const cur = prev[deviceName]
          return {
            ...prev,
            [deviceName]: {
              status: itemStatus,
              result: data.result as unknown as Record<string, unknown>,
              error: itemStatus === 'partial' ? collected.db_error : undefined,
              progress: 100,
              cmdDone: cur?.totalCmds ?? cur?.cmdDone,
              totalCmds: cur?.totalCmds,
              step: 'complete',
            },
          }
        })
        return { position, name: deviceName, pingOk: true, authFailed: false, status: itemStatus }
      } catch (error: unknown) {
        const errMsg = error instanceof Error ? error.message : t('common.collectFailed')
        const errorCode = (error as { code?: string }).code
        // 兼容旧后端：error_code 缺失时按中文文案兜底
        const authFailed = errorCode === 'auth_failed' || /认证失败|用户名或密码错误|authentication failed/i.test(errMsg)
        setBatchStatus(prev => {
          const cur = prev[deviceName]
          return {
            ...prev,
            [deviceName]: {
              status: 'failed', error: errMsg,
              progress: 100,
              cmdDone: cur?.totalCmds ?? cur?.cmdDone,
              totalCmds: cur?.totalCmds,
              step: 'failed',
            },
          }
        })
        return {
          position, name: deviceName, pingOk: true, authFailed, status: 'failed',
          errorCode: errorCode || (authFailed ? 'auth_failed' : 'collect_failed'),
        }
      }
    }

    try {
      // 5 个独立 worker：谁先完成就立刻从队列取下一台，不再等整批完成
      const waveSize = Math.min(maxConcurrent, deviceNames.length)
      const firstWave: Array<CollectOutcome | undefined> = Array(waveSize).fill(undefined)
      let firstWaveDone = 0
      let initialDecided = false
      let pingBreakerArmed = true
      let stopped = false
      let nextPosition = 0

      const onOutcome = (outcome: CollectOutcome) => {
        allResults.push(outcome)

        // 首轮样本按队列位置收集，满了才做网络/密码/磁盘判定；
        // 判定期间队列继续滚动，不会阻塞后续设备。
        if (outcome.position >= 0 && outcome.position < waveSize && !firstWave[outcome.position]) {
          firstWave[outcome.position] = outcome
          firstWaveDone += 1
        }

        if (!initialDecided && firstWaveDone === waveSize) {
          const wave = firstWave.filter((r): r is CollectOutcome => Boolean(r))
          const decision = decideInitialWave(wave, waveSize)
          initialDecided = true
          if (decision) {
            stopped = true
            setBatchStopReason(decision)
            return
          }
          pingBreakerArmed = shouldArmPingBreaker(wave)
        }

        if (outcome.errorCode === 'disk_full') {
          stopped = true
          setBatchStopReason('disk')
          return
        }
        if (initialDecided && pingBreakerArmed && hasThreeConsecutivePingFailures(allResults, waveSize)) {
          stopped = true
          setBatchStopReason('network')
        }
      }

      const runNext = async (): Promise<void> => {
        if (stopped) return
        const position = nextPosition++
        if (position >= deviceNames.length) return
        const outcome = await worker(deviceNames[position], position)
        onOutcome(outcome)
        if (stopped) return
        await runNext()
      }

      const workers: Promise<void>[] = []
      const numWorkers = Math.min(maxConcurrent, deviceNames.length)
      for (let i = 0; i < numWorkers; i++) {
        workers.push(runNext())
      }
      await Promise.all(workers)

      // 熔断后不再重试；否则对登录失败的设备统一跑第二轮（它们已 Ping 通过，跳过重复 Ping）
      if (!stopped) {
        const retryFailed: string[] = []
        const retryNames = retryWorthyNames(allResults)
        if (retryNames.length > 0) {
          setBatchRetryNotice(t('collect.retryRound').replace('{n}', String(retryNames.length)))
          const retryQueue = [...retryNames]
          const retryNext = async (): Promise<void> => {
            const name = retryQueue.shift()
            if (!name) return
            const outcome = await worker(name, -1, true, true)
            if (outcome.errorCode === 'disk_full') {
              setBatchStopReason('disk')
              return
            }
            if (outcome.authFailed) {
              retryFailed.push(name)
              setBatchStatus(prev => ({
                ...prev,
                [name]: {
                  status: 'failed', error: t('collect.retryAuthFailed'),
                  progress: 100, step: 'failed',
                },
              }))
            }
            await retryNext()
          }
          const retryWorkers: Promise<void>[] = []
          // 注意：worker 一启动就会 shift 队列，循环条件不能用会缩小的 queue.length
          const retryWorkerCount = retryConcurrency(maxConcurrent, retryQueue.length)
          for (let i = 0; i < retryWorkerCount; i++) {
            retryWorkers.push(retryNext())
          }
          await Promise.all(retryWorkers)
        }

        // 汇总提示：Ping 不通（未触发熔断）与第二轮仍登录失败的设备
        const pingFailedCount = allResults.filter((r) => !r.pingOk).length
        const parts: string[] = []
        if (pingFailedCount > 0) {
          parts.push(t('collect.summaryPingFailed').replace('{n}', String(pingFailedCount)))
        }
        if (retryFailed.length > 0) {
          parts.push(t('collect.summaryAuthFailed').replace('{n}', String(retryFailed.length)))
        }
        if (parts.length > 0) setBatchSummary(parts.join('；'))
      }
    } finally {
      setBatchRetryNotice('')
      setBatchRunning(false)
      loadDevices()
    }
  }

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDir('asc')
    }
  }

  const sortStyle = (field: string) => ({
    cursor: 'pointer',
    userSelect: 'none',
    '&:hover': { color: 'primary.main' },
    color: sortField === field ? 'primary.main' : 'text.secondary',
  } as const)

  const uniqueLocations: string[] = useMemo(() => [...new Set(devices.map(d => d.location).filter((l): l is string => !!l))].sort(), [devices])

  const filteredDevices = selectedLocation
    ? devices.filter((d) => (d.location || '').toUpperCase() === selectedLocation.toUpperCase())
    : devices

  const sortedDevices = [...filteredDevices].sort((a: Device, b: Device) => {
    const va = (a[sortField] || '').toString().toLowerCase()
    const vb = (b[sortField] || '').toString().toLowerCase()
    return sortDir === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va)
  })

  const allSelected = sortedDevices.length > 0 && sortedDevices.every((d) => selectedDevices.has(d.name))
  const someSelected = sortedDevices.some((d) => selectedDevices.has(d.name)) && !allSelected

  if (loading) {
    return (
      <Container maxWidth="xl" sx={{ py: 4 }}>
        <LinearProgress />
      </Container>
    )
  }

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      {/* 顶部标题栏 + 视图切换 + 位置筛选 */}
      <Paper sx={{ p: 2, mb: 3 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5, gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="h6" sx={{ fontWeight: 600, fontSize: '0.875rem' }}>
            {t('devices.title')}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={viewMode}
              onChange={handleViewModeChange}
              sx={{ mr: 1 }}
            >
              <ToggleButton value="devices" sx={{ fontSize: '0.75rem', px: 1.5 }}>
                {t('devices.onlineView')}
              </ToggleButton>
              <ToggleButton value="offline" sx={{ fontSize: '0.75rem', px: 1.5 }}>
                {t('devices.offlineView')}
              </ToggleButton>
            </ToggleButtonGroup>
            {viewMode === 'devices' && (
              <>
                <Button
                  variant="contained"
                  startIcon={<Add />}
                  onClick={handleOpenDialog}
                  sx={{ px: 2, py: 0.75, fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.02em' }}
                >
                  {t('devices.addDevice')}
                </Button>
                <Button
                  variant="outlined"
                  startIcon={<CloudUpload />}
                  onClick={() => setOpenImport(true)}
                  sx={{ px: 2, py: 0.75, fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.02em' }}
                >
                  {t('import.title') || 'Batch Import'}
                </Button>
              </>
            )}
          </Box>
        </Box>
        {viewMode === 'devices' && (
          <LocationFilter selectedLocation={selectedLocation} onChange={setSelectedLocation} locations={uniqueLocations} />
        )}
      </Paper>

      {/* 离线设备视图 */}
      {viewMode === 'offline' && (
        <Paper sx={{ p: 2, mb: 3 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
            {t('devices.offlineHint')}
          </Typography>
          {offlineLoading ? (
            <LinearProgress />
          ) : offlineDevices.length === 0 ? (
            <Box sx={{ py: 4, textAlign: 'center' }}>
              <Typography variant="body2" color="text.secondary">{t('devices.offlineEmpty')}</Typography>
            </Box>
          ) : (
            <TableContainer>
              <Table size="small" sx={regularTableSx}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>{t('devices.offlineSerial')}</TableCell>
                    <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>{t('devices.offlineModel')}</TableCell>
                    <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>{t('devices.offlineLastDevice')}</TableCell>
                    <TableCell sx={{ fontWeight: 600, fontSize: '0.75rem' }}>{t('devices.offlineLastSeen')}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {offlineDevices.map((od) => (
                    <TableRow key={od.serial_number} hover>
                      <TableCell sx={{ fontSize: '0.75rem' }}>{od.serial_number}</TableCell>
                      <TableCell sx={{ fontSize: '0.75rem' }}>{od.model || '-'}</TableCell>
                      <TableCell sx={{ fontSize: '0.75rem' }}>
                        {od.last_device ? `${od.last_device}${od.last_member ? ` (成员 ${od.last_member})` : ''}` : '-'}
                      </TableCell>
                      <TableCell sx={{ fontSize: '0.75rem', color: 'text.secondary' }}>
                        {od.last_seen ? formatDateTime(od.last_seen) : '-'}
                      </TableCell>
                      <TableCell align="right">
                        <IconButton size="small" color="error" onClick={() => setOfflineToDelete(od)} title={t('devices.delete')} aria-label={t('devices.delete')}>
                          <Delete fontSize="small" />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      )}

      {/* 离线设备删除确认 */}
      <DeleteConfirmDialog
        open={offlineToDelete !== null}
        message={t('devices.offlineConfirmDelete')}
        onCancel={() => setOfflineToDelete(null)}
        onConfirm={handleConfirmOfflineDelete}
      />

      {/* ===== 设备清单视图 ===== */}
      {viewMode === 'devices' && (<>
      {/* 单设备收集进度 */}
      {collecting && selectedDevice && (
        <CollectionProgress
          key={collectKey}
          deviceName={selectedDevice.name}
          deviceIp={selectedDevice.ip}
          onComplete={() => {
            setCollecting(false)
            setCollectPhase(null)
          }}
          onError={(msg) => {
            setCollectError(msg)
            setCollecting(false)
            setCollectPhase(null)
          }}
        />
      )}

      {collectError && !collecting && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setCollectError('')}>
          {collectError}
        </Alert>
      )}

      {batchStopReason === 'network' && (
        <Alert severity="error" sx={{ mb: 2 }}>{t('collect.stopNetwork')}</Alert>
      )}
      {batchStopReason === 'auth' && (
        <Alert severity="error" sx={{ mb: 2 }}>{t('collect.stopAuth')}</Alert>
      )}
      {batchStopReason === 'disk' && (
        <Alert severity="error" sx={{ mb: 2 }}>{t('collect.stopDisk')}</Alert>
      )}
      {batchRetryNotice && (
        <Alert severity="info" sx={{ mb: 2 }}>{batchRetryNotice}</Alert>
      )}
      {batchSummary && (
        <Alert severity="warning" sx={{ mb: 2 }}>{batchSummary}</Alert>
      )}

      {/* 批量收集进度 */}
      <BatchCollectionPanel
          running={batchRunning}
          statuses={batchStatus}
          devices={devices}
          concurrency={batchConcurrency}
        />

      {/* 设备卡片网格 */}
      {selectedLocation && (
        <DeviceCardGrid
          devices={sortedDevices}
          selectedLocation={selectedLocation}
          collecting={collecting}
          onCollect={handleCollect}
          onEdit={handleEdit}
          onDelete={handleDelete}
        />
      )}

      {/* 空状态提示 */}
      {!selectedLocation && devices.length > 0 && (
        <Paper sx={{ p: 4, textAlign: 'center', mb: 4 }}>
          <NetworkWifi sx={{ fontSize: 48, color: 'text.disabled', mb: 2 }} />
          <Typography variant="body1" color="text.secondary" sx={{ mb: 0.5 }}>
            {t('devices.clickLocationHint')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('devices.selectLocationHint')}
          </Typography>
        </Paper>
      )}

      {devices.length === 0 && (
        <Paper sx={{ p: 4, textAlign: 'center', mb: 4 }}>
          <Box sx={{ mb: 3 }}>
            <Storage sx={{ fontSize: 56, color: 'text.disabled' }} />
          </Box>
          <Typography variant="h6" color="text.secondary" sx={{ fontWeight: 500, mb: 1 }}>{t('devices.noDevices')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('devices.noDevicesHint')}</Typography>
          <Button variant="contained" startIcon={<Add />} onClick={handleOpenDialog} sx={{ px: 3, py: 1, fontWeight: 700 }}>
            Add Device
          </Button>
        </Paper>
      )}

      {/* 设备表格 — 无数据时不渲染，避免只剩表头的空表 */}
      {sortedDevices.length > 0 && (
      <DeviceTable
        devices={sortedDevices}
        sortField={sortField}
        sortDir={sortDir}
        sortStyle={sortStyle}
        selectedDevices={selectedDevices}
        batchStatus={batchStatus}
        collecting={collecting}
        allSelected={allSelected}
        someSelected={someSelected}
        totalCount={sortedDevices.length}
        batchRunning={batchRunning}
        batchConcurrency={batchConcurrency}
        batchConcurrencySaving={batchConcurrencySaving}
        onBatchConcurrencyChange={handleBatchConcurrencyChange}
        onSelectAll={handleSelectAll}
        onSelectOne={handleSelectOne}
        onSort={handleSort}
        onCollect={handleCollect}
        onDelete={handleDelete}
        onBatchCollect={handleBatchCollect}
      />
      )}

      {/* 添加设备对话框 */}
      <Dialog open={openDialog} onClose={handleCloseDialog} maxWidth="md" fullWidth>
        <DeviceForm deviceName={null} onSubmit={handleSaveDevice} onCancel={handleCloseDialog} loading={collecting} />
      </Dialog>

      {/* 编辑设备对话框 */}
      <Dialog open={openEditDialog} onClose={handleCloseEditDialog} maxWidth="md" fullWidth>
        <DeviceForm deviceName={editingDevice} onSubmit={handleSaveEdit} onCancel={handleCloseEditDialog} loading={collecting} />
      </Dialog>

      {/* 收集结果对话框 */}
      <CollectResultDialog
        open={openCollect}
        onClose={() => setOpenCollect(false)}
        result={collectResult}
        error={collectError}
        deviceName={selectedDevice?.name}
      />

      {/* 删除确认 */}
      <DeleteConfirmDialog
        open={openConfirm}
        deviceName={selectedDevice?.name}
        onCancel={() => setOpenConfirm(false)}
        onConfirm={handleConfirmDelete}
      />

      {/* 批量导入 */}
      <ImportDialog
        open={openImport}
        onClose={() => setOpenImport(false)}
        onImported={loadDevices}
      />
      </>)}
    </Container>
  )
}

export default DeviceList
