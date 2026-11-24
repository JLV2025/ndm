import { describe, expect, it } from 'vitest'
import zh from '../i18n/zh'
import en from '../i18n/en'
import { ALERT_TYPE_KEYS, alertTypeLabel } from '../shared/alertTypes'

// 与 i18n/index.tsx 的 t(key, fallback) 行为一致
const translate = (dict: Record<string, string>) => (key: string, fallback?: string) => dict[key] ?? fallback ?? key

describe('告警类型', () => {
  it('覆盖后端全部 8 种告警，并且中英文都有文案', () => {
    expect(ALERT_TYPE_KEYS).toEqual([
      'device_reboot',
      'port_sudden_down',
      'port_errors',
      'config_changed',
      'topology_changed',
      'version_mismatch',
      'high_utilization',
      'config_drift',
    ])
    for (const type of ALERT_TYPE_KEYS) {
      expect(zh[`alerts.type_${type}`], `zh 缺少 ${type}`).toBeTruthy()
      expect(en[`alerts.type_${type}`], `en 缺少 ${type}`).toBeTruthy()
    }
  })

  it('config_drift 显示为中文文案', () => {
    expect(alertTypeLabel('config_drift', translate(zh))).toBe('配置漂移')
  })

  it('未知类型回退到原始类型，绝不显示 i18n key', () => {
    const label = alertTypeLabel('future_alert', translate(zh))
    expect(label).toBe('future_alert')
    expect(label).not.toContain('alerts.type_')
  })
})
