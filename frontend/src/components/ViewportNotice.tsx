import { useEffect, useState } from 'react'
import { Alert, Box } from '@mui/material'
import { useI18n } from '../i18n'

/** 设计基准 1920×1200；低于此宽度给出非阻断提示，不做响应式改造 */
export const MIN_VIEWPORT_WIDTH = 1600
const DISMISS_KEY = 'ndm_viewport_notice_dismissed'

export default function ViewportNotice() {
  const { t } = useI18n()
  const [narrow, setNarrow] = useState(() => window.innerWidth < MIN_VIEWPORT_WIDTH)
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem(DISMISS_KEY) === '1')

  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < MIN_VIEWPORT_WIDTH)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  if (!narrow || dismissed) return null

  return (
    <Box sx={{ px: 2, pt: 1 }}>
      <Alert
        severity="info"
        closeText={t('common.close')}
        onClose={() => {
          setDismissed(true)
          sessionStorage.setItem(DISMISS_KEY, '1')
        }}
      >
        {t('app.viewportNotice')}
      </Alert>
    </Box>
  )
}
