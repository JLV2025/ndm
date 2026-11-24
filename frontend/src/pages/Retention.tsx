import React, { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import { DeleteSweep, Refresh, Save } from '@mui/icons-material'
import { useI18n } from '../i18n'
import { regularTableSx } from '../shared/tableDensity'
import { retentionApi } from '../services/api'
import type { RetentionPreview, RetentionStatus } from '../types'

const GB = 1024 ** 3

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n >= GB) return `${(n / GB).toFixed(2)} GB`
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${n} B`
}

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <Box>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="h6" sx={{ fontWeight: 600 }}>{value}</Typography>
  </Box>
)

const Retention: React.FC = () => {
  const { t } = useI18n()
  const [status, setStatus] = useState<RetentionStatus | null>(null)
  const [preview, setPreview] = useState<RetentionPreview | null>(null)
  const [weeks, setWeeks] = useState(16)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  const loadStatus = async () => {
    const s = await retentionApi.status()
    setStatus(s)
    setWeeks(s.weeks)
    return s
  }

  const loadPreview = async (w: number) => {
    const p = await retentionApi.preview(w)
    setPreview(p)
    return p
  }

  useEffect(() => {
    void (async () => {
      setLoading(true)
      try {
        const s = await loadStatus()
        await loadPreview(s.weeks)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    })()
  }, [])

  const lowDisk = useMemo(() => {
    if (!status || !status.disk.total) return false
    const needPct = Math.max(
      status.min_free_percent,
      (status.min_free_gb * GB) / status.disk.total * 100,
    )
    return status.disk.free_percent < needPct
  }, [status])

  const onRefresh = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await loadPreview(weeks)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onSaveSettings = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await retentionApi.saveSettings({
        weeks,
        min_free_gb: status?.min_free_gb ?? 5,
        min_free_percent: status?.min_free_percent ?? 10,
      })
      await loadStatus()
      setMessage(t('retention.saved'))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onApply = async () => {
    setConfirmOpen(false)
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const res = await retentionApi.apply(weeks)
      setMessage(t('retention.applySuccess')
        .replace('{files}', String(res.files_deleted))
        .replace('{size}', fmtBytes(res.bytes_freed)))
      await loadStatus()
      await loadPreview(weeks)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const hasData = !!preview && preview.totals.estimated_bytes > 0

  return (
    <Container maxWidth="xl" sx={{ py: 3 }}>
      <Typography variant="h4" sx={{ fontWeight: 600, mb: 0.5 }}>
        {t('retention.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {t('retention.subtitle')}
      </Typography>

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {message && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert>}
      {lowDisk && <Alert severity="warning" sx={{ mb: 2 }}>{t('retention.lowDisk')}</Alert>}

      {status && (
        <Paper sx={{ p: 2.5, mb: 3 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>
            {t('retention.diskUsage')}
          </Typography>
          <Box sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
            gap: 2,
            mb: 2,
          }}>
            <Stat label={t('retention.diskTotal')} value={fmtBytes(status.disk.total)} />
            <Stat
              label={t('retention.diskFree')}
              value={`${fmtBytes(status.disk.free)} (${status.disk.free_percent.toFixed(1)}%)`}
            />
            <Stat label={t('retention.dataSize')} value={fmtBytes(status.data_root_bytes)} />
            <Stat label={t('retention.dbSize')} value={fmtBytes(status.db_bytes)} />
          </Box>
          <LinearProgress
            variant="determinate"
            value={status.disk.total ? (status.disk.used / status.disk.total) * 100 : 0}
            sx={{ height: 8, borderRadius: 1 }}
          />
        </Paper>
      )}

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 1.5 }}>
          {t('retention.settings')}
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
          <TextField
            type="number"
            size="small"
            label={t('retention.weeks')}
            value={weeks}
            onChange={(e) => setWeeks(Math.max(1, Number(e.target.value) || 1))}
            inputProps={{ min: 1, max: 520 }}
            sx={{ width: 180 }}
          />
          <Typography variant="caption" color="text.secondary">
            {t('retention.weeksHint')}
          </Typography>
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" startIcon={<Refresh />} onClick={onRefresh} disabled={busy}>
            {t('retention.refresh')}
          </Button>
          <Button variant="outlined" startIcon={<Save />} onClick={onSaveSettings} disabled={busy}>
            {t('retention.saveSettings')}
          </Button>
        </Stack>
      </Paper>

      <Paper sx={{ p: 2.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {t('retention.preview')}
          </Typography>
          <Button
            color="error"
            variant="contained"
            startIcon={<DeleteSweep />}
            disabled={!hasData || busy}
            onClick={() => setConfirmOpen(true)}
          >
            {t('retention.execute')}
          </Button>
        </Box>

        {preview && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {t('retention.cutoff')}: <strong>{preview.cutoff_week}</strong>
              {' · '}{t('retention.keepWeeksValue').replace('{n}', String(preview.keep_weeks))}
              {' · '}{t('retention.files')}: {preview.files.length}
              {' ('}{fmtBytes(preview.totals.files_bytes ?? 0)}{') · '}
              {t('retention.dbPayload')}: {fmtBytes(preview.db.totals.estimated_bytes)}
              {' · '}{t('retention.estimated')}: <strong>{fmtBytes(preview.totals.estimated_bytes)}</strong>
            </Typography>

            {!hasData && <Alert severity="success">{t('retention.noData')}</Alert>}

            {preview.files.length > 0 && (
              <>
                <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
                  {t('retention.files')}
                </Typography>
                <TableContainer sx={{ maxHeight: 280 }}>
                  <Table size="small" stickyHeader sx={regularTableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('retention.device')}</TableCell>
                        <TableCell>{t('retention.week')}</TableCell>
                        <TableCell align="right">{t('retention.size')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {preview.files.map((f) => (
                        <TableRow key={`${f.device}-${f.week}`}>
                          <TableCell>{f.device}</TableCell>
                          <TableCell>{f.legacy ? t('retention.legacyArchive') : f.week}</TableCell>
                          <TableCell align="right">{fmtBytes(f.size_bytes)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}

            {preview.db.devices.length > 0 && (
              <>
                <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
                  {t('retention.dbPayload')}
                </Typography>
                <TableContainer sx={{ maxHeight: 360 }}>
                  <Table size="small" stickyHeader sx={regularTableSx}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('retention.device')}</TableCell>
                        <TableCell>{t('retention.week')}</TableCell>
                        <TableCell align="right">{t('retention.config')}</TableCell>
                        <TableCell align="right">{t('retention.logs')}</TableCell>
                        <TableCell align="right">{t('retention.stp')}</TableCell>
                        <TableCell align="right">{t('retention.ports')}</TableCell>
                        <TableCell align="right">{t('retention.neighbors')}</TableCell>
                        <TableCell align="right">{t('retention.estimated')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {preview.db.devices.flatMap((d) => d.weeks.map((w) => (
                        <TableRow key={`${d.device}-${w.week}`}>
                          <TableCell>{d.device}</TableCell>
                          <TableCell>{w.week}</TableCell>
                          <TableCell align="right">{w.config_rows}</TableCell>
                          <TableCell align="right">{w.logs_rows}</TableCell>
                          <TableCell align="right">{w.stp_rows}</TableCell>
                          <TableCell align="right">{w.port_rows}</TableCell>
                          <TableCell align="right">{w.neighbors_rows}</TableCell>
                          <TableCell align="right">{fmtBytes(w.estimated_bytes)}</TableCell>
                        </TableRow>
                      )))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}
          </>
        )}
      </Paper>

      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('retention.confirmTitle')}</DialogTitle>
        <DialogContent dividers>
          <Alert severity="warning" sx={{ mb: 2 }}>{t('retention.confirmWarning')}</Alert>
          <Typography variant="body2">
            {t('retention.confirmBody')
              .replace('{weeks}', String(weeks))
              .replace('{files}', String(preview?.files.length ?? 0))
              .replace('{size}', fmtBytes(preview?.totals.estimated_bytes ?? 0))}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)}>{t('retention.cancel')}</Button>
          <Button color="error" variant="contained" onClick={onApply} disabled={busy}>
            {t('retention.confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  )
}

export default Retention
