import { describe, expect, it } from 'vitest'
import {
  authFailureNames,
  decideInitialWave,
  hasThreeConsecutivePingFailures,
  normalizeConcurrency,
  retryConcurrency,
  retryWorthyNames,
  shouldArmPingBreaker,
  type CollectOutcome,
} from '../pages/batchPolicy'

function outcome(
  position: number,
  name: string,
  pingOk: boolean,
  authFailed = false,
): CollectOutcome {
  return {
    position,
    name,
    pingOk,
    authFailed,
    status: pingOk && !authFailed ? 'success' : 'failed',
  }
}

describe('decideInitialWave', () => {
  it('前 3 台都 Ping 不通 → network', () => {
    expect(decideInitialWave([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
    ])).toBe('network')
  })

  it('前 3 台都 Ping 通但都登录失败 → auth', () => {
    expect(decideInitialWave([
      outcome(0, 'a', true, true),
      outcome(1, 'b', true, true),
      outcome(2, 'c', true, true),
    ])).toBe('auth')
  })

  it('有一台成功就不熔断', () => {
    expect(decideInitialWave([
      outcome(0, 'a', true, true),
      outcome(1, 'b', true, false),
      outcome(2, 'c', true, true),
    ])).toBeNull()
  })

  it('不足 3 台不熔断', () => {
    expect(decideInitialWave([outcome(0, 'a', true, true)])).toBeNull()
  })

  it('任一台磁盘空间不足 → disk', () => {
    const a = outcome(0, 'a', true)
    a.errorCode = 'disk_full'
    expect(decideInitialWave([
      a,
      outcome(1, 'b', true),
      outcome(2, 'c', true),
    ])).toBe('disk')
  })

  it('waveSize=6：前 3 台失败、后 3 台成功 → 不熔断', () => {
    expect(decideInitialWave([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
      outcome(3, 'd', true),
      outcome(4, 'e', true),
      outcome(5, 'f', true),
    ], 6)).toBeNull()
  })

  it('waveSize=6：6 台都 Ping 不通 → network', () => {
    expect(decideInitialWave(
      Array.from({ length: 6 }, (_, i) => outcome(i, String(i), false)),
      6,
    )).toBe('network')
  })

  it('waveSize=6：6 台都探测通但都登录失败 → auth', () => {
    expect(decideInitialWave(
      Array.from({ length: 6 }, (_, i) => outcome(i, String(i), true, true)),
      6,
    )).toBe('auth')
  })

  it('waveSize=6：不足 6 台不熔断', () => {
    expect(decideInitialWave([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
      outcome(3, 'd', false),
    ], 6)).toBeNull()
  })

  it('waveSize=2：2 台都 Ping 不通 → 样本不足，不熔断', () => {
    expect(decideInitialWave([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
    ], 2)).toBeNull()
  })

  it('waveSize=2：2 台都登录失败 → 样本不足，不熔断', () => {
    expect(decideInitialWave([
      outcome(0, 'a', true, true),
      outcome(1, 'b', true, true),
    ], 2)).toBeNull()
  })

  it('waveSize=2：磁盘不足仍然优先熔断', () => {
    const a = outcome(0, 'a', true)
    a.errorCode = 'disk_full'
    expect(decideInitialWave([a, outcome(1, 'b', true)], 2)).toBe('disk')
  })
})

describe('shouldArmPingBreaker', () => {
  it('队首前 3 台都 Ping 通 → 第一道保险取消', () => {
    expect(shouldArmPingBreaker([
      outcome(0, 'a', true),
      outcome(1, 'b', true),
      outcome(2, 'c', true),
    ])).toBe(false)
  })

  it('有一台 Ping 不通 → 第一道保险保持', () => {
    expect(shouldArmPingBreaker([
      outcome(0, 'a', true),
      outcome(1, 'b', false),
      outcome(2, 'c', true),
    ])).toBe(true)
  })
})

describe('hasThreeConsecutivePingFailures', () => {
  it('队列位置 1/2/3 连续失败 → true', () => {
    expect(hasThreeConsecutivePingFailures([
      outcome(0, 'a', true),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
      outcome(3, 'd', false),
    ])).toBe(true)
  })

  it('中间夹一台成功 → false', () => {
    expect(hasThreeConsecutivePingFailures([
      outcome(0, 'a', false),
      outcome(1, 'b', true),
      outcome(2, 'c', false),
      outcome(3, 'd', false),
    ])).toBe(false)
  })

  it('只完成 2 台 → false', () => {
    expect(hasThreeConsecutivePingFailures([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
    ])).toBe(false)
  })

  it('startPosition 排除首轮失败：首轮 3 台失败、后续都成功 → false', () => {
    expect(hasThreeConsecutivePingFailures([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
      outcome(3, 'd', true),
      outcome(4, 'e', true),
      outcome(5, 'f', true),
      outcome(6, 'g', true),
      outcome(7, 'h', true),
      outcome(8, 'i', true),
    ], 6)).toBe(false)
  })

  it('startPosition 之后连续 3 台失败 → true', () => {
    expect(hasThreeConsecutivePingFailures([
      outcome(0, 'a', false),
      outcome(1, 'b', false),
      outcome(2, 'c', false),
      outcome(3, 'd', true),
      outcome(4, 'e', true),
      outcome(5, 'f', true),
      outcome(6, 'g', false),
      outcome(7, 'h', false),
      outcome(8, 'i', false),
    ], 6)).toBe(true)
  })
})

describe('retryConcurrency', () => {
  it('重试轮并发不超过 4，即使主并发更高', () => {
    expect(retryConcurrency(6, 10)).toBe(4)
  })

  it('主并发低于 4 时取主并发', () => {
    expect(retryConcurrency(3, 10)).toBe(3)
  })

  it('队列不足时取队列长度', () => {
    expect(retryConcurrency(6, 2)).toBe(2)
  })
})

describe('normalizeConcurrency', () => {
  it('保留 1–5 之间的整数', () => {
    expect(normalizeConcurrency(5)).toBe(5)
  })

  it('低于 1 → 1', () => {
    expect(normalizeConcurrency(0)).toBe(1)
    expect(normalizeConcurrency(-3)).toBe(1)
  })

  it('高于 5 → 5', () => {
    expect(normalizeConcurrency(6)).toBe(5)
    expect(normalizeConcurrency(99)).toBe(5)
  })

  it('非数字 → 回退 5', () => {
    expect(normalizeConcurrency(undefined)).toBe(5)
    expect(normalizeConcurrency('abc')).toBe(5)
  })

  it('小数向下取整', () => {
    expect(normalizeConcurrency(4.9)).toBe(4)
  })
})

describe('authFailureNames', () => {
  it('只收集鉴权失败的设备', () => {
    expect(authFailureNames([
      outcome(0, 'a', true, true),
      outcome(1, 'b', false),
      outcome(2, 'c', true, true),
    ])).toEqual(['a', 'c'])
  })
})

describe('retryWorthyNames', () => {
  it('第二轮同时重试登录失败与空配置设备', () => {
    const empty = outcome(1, 'b', true)
    empty.errorCode = 'empty_config'
    expect(retryWorthyNames([
      outcome(0, 'a', true, true),
      empty,
      outcome(2, 'c', true),
    ])).toEqual(['a', 'b'])
  })
})
