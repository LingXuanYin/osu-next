// 22e-2a：HealthProcessor 的失败钩子单测（补齐 `addFailCondition` 与 `triggerFailure` 的直接用例，以及 `addFailVeto` 的
// 「否决器抛错」「多个否决器」边界）。现有的 healthProcessor.failVeto.test.mts 不改。
//
// 官方对应：`HealthProcessor.cs` 的 `FailConditions`（反射 Invoke，任一真即满足）与 `Failed` 事件（任一订阅返回 false 即否决，
// 不捕获异常，所以抛错冒泡）。本仓：`meetsAnyFailCondition`（healthProcessor.ts:154-157）与 `triggerFailure`（:90-97）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from './hitResult.ts'
import { createJudgementResult } from './judgementResult.ts'
import { HealthProcessor } from './healthProcessor.ts'

/** 不掉血：只让失败条件与否决决定结果。 */
class StillHealthProcessor extends HealthProcessor {
  protected override getHealthIncreaseFor(): number {
    return 0
  }
}

function judge(type: HitResult, endTimeMs: number) {
  return createJudgementResult({ type, maxResult: HitResult.Great, endTimeMs, timeOffsetMs: 0 })
}

test('addFailCondition：条件返回 true 即失败，并记下让它成立的那次判定的处理时刻', () => {
  const hp = new StillHealthProcessor()
  hp.addFailCondition((_p, result) => result.type === HitResult.Miss)
  hp.applyResult(judge(HitResult.Great, 1000))
  assert.equal(hp.hasFailed, false)
  hp.applyResult(judge(HitResult.Miss, 2000))
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 2000)
})

test('addFailCondition：条件收到的第一个参数是这个 HealthProcessor 自己，第二个参数是这次判定', () => {
  const hp = new StillHealthProcessor()
  const seen: Array<{ same: boolean; type: unknown }> = []
  hp.addFailCondition((processor, result) => {
    seen.push({ same: processor === hp, type: result.type })
    return false
  })
  hp.applyResult(judge(HitResult.Ok, 1000))
  assert.deepEqual(seen, [{ same: true, type: HitResult.Ok }])
})

test('addFailCondition：多条件任一为真即失败；全为假不失败', () => {
  const misses = new StillHealthProcessor()
  misses.addFailCondition((_p, r) => r.type === HitResult.Miss)
  misses.addFailCondition((_p, r) => r.type === HitResult.Ok)
  misses.applyResult(judge(HitResult.Great, 1000))
  assert.equal(misses.hasFailed, false, '两条都为假')
  misses.applyResult(judge(HitResult.Ok, 2000))
  assert.equal(misses.hasFailed, true, '第二条为真')
  assert.equal(misses.failTimeMs, 2000)
})

test('addFailCondition：条件抛错照样冒泡，HP 不闩锁', () => {
  const hp = new StillHealthProcessor()
  hp.addFailCondition(() => {
    throw new Error('cond boom')
  })
  assert.throws(() => hp.applyResult(judge(HitResult.Miss, 1000)), /cond boom/)
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.failTimeMs, null)
})

test('triggerFailure：无否决器时直接失败，并记下传入的时刻', () => {
  const hp = new StillHealthProcessor()
  hp.triggerFailure(1234)
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 1234)
})

test('triggerFailure：已经失败之后再调用是空操作——不再问否决器，failTimeMs 不变', () => {
  let asked = 0
  const hp = new StillHealthProcessor()
  hp.addFailVeto(() => {
    asked++
    return true
  })
  hp.triggerFailure(1000)
  hp.triggerFailure(2000)
  assert.equal(asked, 1)
  assert.equal(hp.failTimeMs, 1000)
})

test('triggerFailure：任一否决器返回 false 即否决，不闩锁', () => {
  const hp = new StillHealthProcessor()
  hp.addFailVeto(() => true)
  hp.addFailVeto(() => false)
  hp.triggerFailure(1000)
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.failTimeMs, null)
})

test('addFailVeto：否决器抛错照样冒泡（官方 Failed?.Invoke 不捕获），HP 不闩锁', () => {
  const hp = new StillHealthProcessor()
  hp.addFailVeto(() => {
    throw new Error('veto boom')
  })
  assert.throws(() => hp.triggerFailure(1000), /veto boom/)
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.failTimeMs, null)
})

test('addFailVeto：多个否决器按挂载顺序问，遇 false 即停——后面的否决器不被调用', () => {
  const seen: string[] = []
  const hp = new StillHealthProcessor()
  hp.addFailVeto(() => {
    seen.push('a')
    return false
  })
  hp.addFailVeto(() => {
    seen.push('b')
    return true
  })
  hp.triggerFailure(1000)
  assert.deepEqual(seen, ['a'])
  assert.equal(hp.hasFailed, false)
})

test('addFailVeto：多个否决器全部返回 true 才放行', () => {
  const seen: string[] = []
  const hp = new StillHealthProcessor()
  hp.addFailVeto(() => {
    seen.push('a')
    return true
  })
  hp.addFailVeto(() => {
    seen.push('b')
    return true
  })
  hp.triggerFailure(1000)
  assert.deepEqual(seen, ['a', 'b'])
  assert.equal(hp.hasFailed, true)
})
