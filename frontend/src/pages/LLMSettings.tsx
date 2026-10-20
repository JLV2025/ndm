import { useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  IconButton,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { Add, Delete, Save } from '@mui/icons-material'
import { useI18n } from '../i18n'
import { llmApi } from '../services/api'

interface Provider {
  name: string
  base_url: string
  api_key: string
  model: string
}

const EMPTY_PROVIDER: Provider = { name: '', base_url: '', api_key: '', model: '' }

/** LLM 配置页：日志分析与专家简报共用，Provider 列表顺序即回退顺序 */
export default function LLMSettings() {
  const { t } = useI18n()
  const [timeout, setTimeout_] = useState(30)
  const [providers, setProviders] = useState<Provider[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    let alive = true
    llmApi.getSettings()
      .then(r => {
        if (!alive) return
        setTimeout_(r.data.timeout ?? 30)
        setProviders(Array.isArray(r.data.providers) ? r.data.providers : [])
      })
      .catch(e => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => { alive = false }
  }, [])

  const updateProvider = (i: number, field: keyof Provider, val: string) => {
    setProviders(prev => prev.map((p, idx) => idx === i ? { ...p, [field]: val } : p))
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setMessage('')
    try {
      await llmApi.saveSettings({ timeout, providers })
      setMessage(t('llm.saveSuccess'))
    } catch (e) {
      setError(e instanceof Error ? e.message : t('llm.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Container maxWidth="lg" sx={{ py: 3 }}>
      <Typography variant="h4" sx={{ fontWeight: 600, mb: 0.5 }}>
        {t('llm.title')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {t('llm.subtitle')}
      </Typography>

      {loading && <LinearProgress sx={{ mb: 2 }} />}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {message && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert>}

      {!loading && (
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>
            {t('llm.general')}
          </Typography>
          <TextField
            type="number"
            size="small"
            label={t('llm.timeout')}
            value={timeout}
            onChange={e => setTimeout_(Math.max(1, Number(e.target.value) || 1))}
            inputProps={{ min: 1, max: 600 }}
            helperText={t('llm.timeoutHint')}
            sx={{ width: 220, mb: 3 }}
          />

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 0.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
              {t('llm.providers')}
            </Typography>
            <Box sx={{ flex: 1 }} />
            <Button
              startIcon={<Add />}
              variant="outlined"
              size="small"
              onClick={() => setProviders(prev => [...prev, { ...EMPTY_PROVIDER }])}
            >
              {t('llm.addProvider')}
            </Button>
          </Box>
          <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 2 }}>
            {t('llm.providersHint')}
          </Typography>

          <Stack spacing={1.5}>
            {providers.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                {t('llm.noProviders')}
              </Typography>
            )}
            {providers.map((p, i) => (
              <Box
                key={i}
                sx={{
                  p: 2,
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: 1,
                  bgcolor: 'rgba(255, 255, 255, 0.015)',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', mb: 1.5 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                    {t('llm.providerIndex').replace('{n}', String(i + 1))}
                  </Typography>
                  <Box sx={{ flex: 1 }} />
                  <IconButton
                    onClick={() => setProviders(prev => prev.filter((_, idx) => idx !== i))}
                    color="error"
                    size="small"
                    aria-label={t('llm.remove')}
                  >
                    <Delete fontSize="small" />
                  </IconButton>
                </Box>
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', md: '180px 1fr 220px 180px' },
                    gap: 1.5,
                  }}
                >
                  <TextField
                    label={t('llm.providerName')}
                    size="small"
                    value={p.name}
                    onChange={e => updateProvider(i, 'name', e.target.value)}
                  />
                  <TextField
                    label={t('llm.baseUrl')}
                    size="small"
                    value={p.base_url}
                    onChange={e => updateProvider(i, 'base_url', e.target.value)}
                  />
                  <TextField
                    label={t('llm.apiKey')}
                    size="small"
                    type="password"
                    value={p.api_key}
                    onChange={e => updateProvider(i, 'api_key', e.target.value)}
                  />
                  <TextField
                    label={t('llm.model')}
                    size="small"
                    value={p.model}
                    onChange={e => updateProvider(i, 'model', e.target.value)}
                  />
                </Box>
              </Box>
            ))}
          </Stack>

          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 3 }}>
            <Button
              variant="contained"
              startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />}
              onClick={handleSave}
              disabled={saving}
            >
              {t('llm.save')}
            </Button>
          </Box>
        </Paper>
      )}
    </Container>
  )
}
