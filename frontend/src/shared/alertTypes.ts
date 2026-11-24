/** 后端告警类型 → 前端筛选/展示的唯一清单（新增类型时只改这里 + i18n） */
export const ALERT_TYPE_KEYS = [
  'device_reboot',
  'port_sudden_down',
  'port_errors',
  'config_changed',
  'topology_changed',
  'version_mismatch',
  'high_utilization',
  'config_drift',
] as const

export type AlertTypeKey = (typeof ALERT_TYPE_KEYS)[number]

type Translate = (key: string, fallback?: string) => string

/**
 * 告警类型文案。未知类型回退到原始类型，避免把 `alerts.type_xxx` 直接暴露给用户。
 * `t` 是 i18n/index.tsx 的 t(key, fallback)。
 */
export function alertTypeLabel(type: string, t: Translate): string {
  return t(`alerts.type_${type}`, type)
}
