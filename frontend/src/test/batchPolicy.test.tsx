import { describe, expect, it } from 'vitest'
import {
  authFailureNames,
  decideInitialWave,
  hasThreeConsecutivePingFailures,
  normalizeConcurrency,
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
})

describe('normalizeConcurrency', () => {
  it('保留 1–8 之间的整数', () => {
    expect(normalizeConcurrency(6)).toBe(6)
  })

  it('低于 1 → 1', () => {
    expect(normalizeConcurrency(0)).toBe(1)
    expect(normalizeConcurrency(-3)).toBe(1)
  })

  it('高于 8 → 8', () => {
    expect(normalizeConcurrency(99)).toBe(8)
  })

  it('非数字 → 回退 3', () => {
    expect(normalizeConcurrency(undefined)).toBe(3)
    expect(normalizeConcurrency('abc')).toBe(3)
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
