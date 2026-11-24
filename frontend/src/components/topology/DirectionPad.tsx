import { Paper, IconButton, Stack } from '@mui/material'
import {
  KeyboardArrowUp, KeyboardArrowDown, KeyboardArrowLeft, KeyboardArrowRight,
  RestartAlt as ResetIcon,
} from '@mui/icons-material'

interface DirectionPadProps {
  step?: number
  onUp: () => void
  onDown: () => void
  onLeft: () => void
  onRight: () => void
  onReset: () => void
}

export default function DirectionPad({
  step = 10,
  onUp, onDown, onLeft, onRight, onReset,
}: DirectionPadProps) {
  const btnSx = { color: '#94a3b8', p: 0.3 }

  return (
    <Paper
      sx={{
        p: 0.3, borderRadius: 2,
        bgcolor: 'rgba(15, 18, 35, 0.85)', backdropFilter: 'blur(8px)',
        border: '1px solid #334155',
      }}
    >
      <Stack spacing={0.1} alignItems="center">
        <IconButton size="small" aria-label="上移" onClick={onUp} sx={btnSx}>
          <KeyboardArrowUp fontSize="small" />
        </IconButton>
        <Stack direction="row" spacing={0.1}>
          <IconButton size="small" aria-label="左移" onClick={onLeft} sx={btnSx}>
            <KeyboardArrowLeft fontSize="small" />
          </IconButton>
          <IconButton size="small" aria-label="重置视图" onClick={onReset} sx={{ color: '#64748b', p: 0.3 }}>
            <ResetIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" aria-label="右移" onClick={onRight} sx={btnSx}>
            <KeyboardArrowRight fontSize="small" />
          </IconButton>
        </Stack>
        <IconButton size="small" aria-label="下移" onClick={onDown} sx={btnSx}>
          <KeyboardArrowDown fontSize="small" />
        </IconButton>
      </Stack>
    </Paper>
  )
}
