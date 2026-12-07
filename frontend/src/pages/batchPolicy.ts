/**
 * 批量采集的熔断/重试判定（纯函数，便于单测）。
 *
 * 规则：
 * - 首轮 waveSize 台同时 Ping + 登录；网络/认证判定至少 3 台样本
 *   （避免 max_parallel=1/2 时单台失败就误停整批）。
 * - 后续任意连续 3 个队列位置都 Ping 不通 → 网络问题。
 * - 登录失败设备在主批次结束后统一重试一轮。
 */

export interface CollectOutcome {
  /** 队列位置（0 开始）；重试轮用 -1，不参与判定 */
  position: number
  name: string
  pingOk: boolean
  authFailed: boolean
  status: 'success' | 'partial' | 'failed'
  errorCode?: string
}

export type InitialDecision = 'network' | 'auth' | 'disk' | null

/** 把后端 max_parallel 规范到 1–8；非数字回退 fallback（默认 3）。 */
export function normalizeConcurrency(value: unknown, fallback = 3): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(1, Math.min(8, Math.trunc(n)))
}

/** 首轮 waveSize 台（按队列顺序）的判定；默认 3 保持既有语义。 */
export function decideInitialWave(results: CollectOutcome[], waveSize = 3): InitialDecision {
  if (results.length < waveSize) return null
  const wave = results.slice(0, waveSize)
  // 磁盘满时所有设备都会立刻返回 disk_full —— 优先停止整批
  if (wave.some((r) => r.errorCode === 'disk_full')) return 'disk'
  // 网络/认证判定至少 3 台样本；1–2 台全失败不足以证明是全局问题
  if (wave.length < 3) return null
  if (wave.every((r) => !r.pingOk)) return 'network'
  if (wave.every((r) => r.pingOk && r.authFailed)) return 'auth'
  return null
}

/** 第二轮重试并发：不超过主并发、4、队列长度；重试轮保护 AAA/TACACS。 */
export function retryConcurrency(maxConcurrent: number, queueLength: number): number {
  return Math.max(0, Math.min(maxConcurrent, 4, queueLength))
}

/** 首轮 waveSize 台都 Ping 通 → 第一道熔断保险取消（返回 false）。 */
export function shouldArmPingBreaker(firstResults: CollectOutcome[]): boolean {
  return !firstResults.every((r) => r.pingOk)
}

/**
 * 任意连续 3 个队列位置都 Ping 不通 → 网络问题。
 * ``startPosition`` 之前的结果不参与（首轮由 decideInitialWave 判定，
 * 避免“首轮 3 台失败、后 3 台正常”在后续 worker 完成时被立刻误停）。
 */
export function hasThreeConsecutivePingFailures(
  results: CollectOutcome[],
  startPosition = 0,
): boolean {
  const byPosition = new Map(
    results
      .filter((r) => r.position >= startPosition)
      .map((r) => [r.position, r.pingOk]),
  )
  const positions = [...byPosition.keys()].sort((a, b) => a - b)
  for (let i = 0; i + 2 < positions.length; i++) {
    const start = positions[i]
    if (positions[i + 1] !== start + 1 || positions[i + 2] !== start + 2) continue
    if (!byPosition.get(start) && !byPosition.get(start + 1) && !byPosition.get(start + 2)) {
      return true
    }
  }
  return false
}

/** 主批次结束后需要重试的登录失败设备（按队列顺序去重）。 */
export function authFailureNames(results: CollectOutcome[]): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const r of [...results].sort((a, b) => a.position - b.position)) {
    if (r.authFailed && !seen.has(r.name)) {
      seen.add(r.name)
      names.push(r.name)
    }
  }
  return names
}

/**
 * 第二轮重试范围：登录失败 + 配置为空（empty_config）。
 * 空配置设备第一轮已经重连过一次，第二轮改用慢速读取，但不再二次登录。
 */
export function retryWorthyNames(results: CollectOutcome[]): string[] {
  const seen = new Set<string>()
  const names: string[] = []
  for (const r of [...results].sort((a, b) => a.position - b.position)) {
    if ((r.authFailed || r.errorCode === 'empty_config') && !seen.has(r.name)) {
      seen.add(r.name)
      names.push(r.name)
    }
  }
  return names
}
