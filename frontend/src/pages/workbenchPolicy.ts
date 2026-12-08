/** 修复工作台纯函数（便于 vitest 单测）。 */
import type { WorkbenchSuggestedCommand } from '../types'

/** 审计引擎平台 → 展示标签（与后端 PLATFORM_LABEL 保持一致）。 */
export const PLATFORM_LABELS: Record<string, string> = {
  cx: 'Aruba AOS-CX',
  cisco: 'Cisco IOS / IOS-XE',
  unknown: '未知平台',
}

export const platformLabel = (platform?: string): string =>
  PLATFORM_LABELS[platform || ''] || platform || PLATFORM_LABELS.unknown

/** 秒 → mm:ss（不足 1 小时）或 h:mm:ss。 */
export function formatRemaining(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 按查询 / 配置模式分组；顺序保持模型输出顺序。 */
export function groupSuggestedCommands(commands: WorkbenchSuggestedCommand[]): {
  show: WorkbenchSuggestedCommand[]
  config: WorkbenchSuggestedCommand[]
} {
  const show: WorkbenchSuggestedCommand[] = []
  const config: WorkbenchSuggestedCommand[] = []
  for (const cmd of commands || []) {
    if (cmd.mode === 'show') show.push(cmd)
    else config.push(cmd)
  }
  return { show, config }
}

/** 可填入控制台的命令：模式匹配且未被拦截。 */
export function safeCommandsForFill(
  commands: WorkbenchSuggestedCommand[],
  mode: 'show' | 'config',
): string[] {
  return (commands || [])
    .filter((c) => c.mode === mode && !c.check?.blocked)
    .map((c) => c.command)
}
