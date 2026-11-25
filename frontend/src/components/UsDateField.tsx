import { useEffect, useState } from 'react'
import { TextField, type SxProps, type Theme } from '@mui/material'
import { useI18n } from '../i18n'
import { isoToUsDate, usDateToIso } from '../shared/usDate'

interface Props {
  label: string
  /** ISO 日期（YYYY-MM-DD）或空串 */
  value: string
  onChange: (iso: string) => void
  sx?: SxProps<Theme>
}

/**
 * 美式日期输入：显示 mm/dd/yyyy，内部/接口使用 ISO（YYYY-MM-DD）。
 * 原生 <input type="date"> 的显示格式随浏览器区域设置变化，无法保证公司要求的格式。
 */
export default function UsDateField({ label, value, onChange, sx }: Props) {
  const { t } = useI18n()
  const [text, setText] = useState(() => isoToUsDate(value))
  const [touched, setTouched] = useState(false)

  // 外部值变化（重置筛选等）时同步显示
  useEffect(() => {
    setText(isoToUsDate(value))
  }, [value])

  const invalid = text.trim() !== '' && usDateToIso(text) === null

  return (
    <TextField
      size="small"
      label={label}
      placeholder="mm/dd/yyyy"
      InputLabelProps={{ shrink: true }}
      value={text}
      onChange={(e) => {
        const next = e.target.value
        setText(next)
        const iso = usDateToIso(next)
        if (iso) onChange(iso)
        else if (next.trim() === '') onChange('')
      }}
      onBlur={() => setTouched(true)}
      error={touched && invalid}
      helperText={touched && invalid ? t('common.invalidDate') : undefined}
      sx={sx}
    />
  )
}
