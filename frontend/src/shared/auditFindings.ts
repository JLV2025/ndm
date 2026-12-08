/** 审计发现 → 配色与行号索引（Viewer 与修复工作台共用）。
 *
 * 标红只认 finding.lines 行号，**禁止拿证据文本回配置里搜**——
 * 实测多数配置带行尾空格，文本匹配必然错位。
 */

export interface FindingColor {
  bg: string
  text: string
  border: string
}

export interface FindingLike {
  level: string
  lines?: number[]
  exempt?: { status: string }
}

/** 档位 → 配色。**刻意不用红色系**——这是"建议强度"不是"违规等级"。 */
export const LEVEL_COLORS: Record<string, FindingColor> = {
  '强烈建议': { bg: 'rgba(245,158,11,0.14)', text: '#FBBF24', border: '#F59E0B' },
  '风险提示': { bg: 'rgba(168,85,247,0.14)', text: '#C084FC', border: '#A855F7' },
  '改进建议': { bg: 'rgba(59,130,246,0.12)', text: '#60A5FA', border: '#3B82F6' },
  '可选优化': { bg: 'rgba(148,163,184,0.12)', text: '#94A3B8', border: '#64748B' },
  '需人工判断': { bg: 'rgba(45,212,110,0.10)', text: '#5CE68C', border: '#2DD46E' },
}

export const levelColor = (lv: string): FindingColor =>
  LEVEL_COLORS[lv] || LEVEL_COLORS['改进建议']

/** 已批准例外 → 中性灰（已不属待办，但仍要可见可追溯）。 */
export const EXEMPT_COLOR: FindingColor = {
  bg: 'rgba(148,163,184,0.10)', text: '#94A3B8', border: '#64748B',
}

export const isExempted = (f: { exempt?: { status: string } }): boolean =>
  f.exempt?.status === 'active' || f.exempt?.status === 'expiring'

export const findingColor = (f: FindingLike): FindingColor =>
  isExempted(f) ? EXEMPT_COLOR : levelColor(f.level)

/** 行号 → 该行上的发现（前端标红唯一数据源）。 */
export function buildLineFindingsMap<T extends FindingLike>(
  findings: T[],
): Map<number, T[]> {
  const map = new Map<number, T[]>()
  for (const f of findings) {
    for (const ln of f.lines || []) {
      const arr = map.get(ln)
      if (arr) arr.push(f)
      else map.set(ln, [f])
    }
  }
  return map
}
