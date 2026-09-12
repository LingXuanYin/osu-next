// 官方没有为 `ModAdaptiveSpeed` 留下可搬运的单元测试黄金向量（`$OW_REF_ROOT/osu` 里
// `git ls-files | grep -i AdaptiveSpeed` 只有实现文件，没有 `*Test.cs`）——这里的数字是照着
// `git show pinned-b11b274d:osu.Game/Rulesets/Mods/ModAdaptiveSpeed.cs` 与
// `git show pinned-framework-2026.629.0:osu.Framework/Utils/Interpolation.cs` 的公式手推的，
// 每条用例都在注释里写出推导过程，不是凭感觉写的"预期值"。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ADAPTIVE_MAX_RATE_CHANGE,
  ADAPTIVE_RATE_CHANGE_ON_MISS,
  ADAPTIVE_RECENT_RATE_COUNT,
  applyAdaptiveSpeedRateForDifficulty,
  computePrecedingEndTimes,
  createAdaptiveSpeedState,
  dampContinuously,
  getRelativeRateChange,
  pushHitResult,
  revertHitResult,
  stepFrame,
} from './adaptiveSpeedRate.ts'

function assertClose(actual: number, expected: number, epsilon = 1e-9): void {
  assert.ok(Math.abs(actual - expected) < epsilon, `expected ${actual} to be close to ${expected}`)
}

test('createAdaptiveSpeedState：8 格队列全部填 initialRate，targetRate/speedChange 也等于它', () => {
  const state = createAdaptiveSpeedState(1.2)
  assert.equal(state.recentRates.length, ADAPTIVE_RECENT_RATE_COUNT)
  assert.deepEqual([...state.recentRates], Array(8).fill(1.2))
  assert.equal(state.targetRate, 1.2)
  assert.equal(state.speedChange, 1.2)
})

test('getRelativeRateChange：miss 恒返回 0.95，不看时间参数', () => {
  assert.equal(
    getRelativeRateChange({ isHit: false, hitObjectEndTimeMs: 999, precedingEndTimeMs: 1, timeAbsoluteMs: 500 }),
    ADAPTIVE_RATE_CHANGE_ON_MISS,
  )
})

test('getRelativeRateChange：命中，未越界时按 (endTime-prevEnd)/(timeAbsolute-prevEnd) 原样返回', () => {
  // 官方示例本身（源码注释里的例子）：上一物件结束于 500，本物件应该结束于 1000，
  // 玩家在 980 打中 ⇒ (1000-500)/(980-500) = 500/480 = 1.041666...
  const result = getRelativeRateChange({ isHit: true, hitObjectEndTimeMs: 1000, precedingEndTimeMs: 500, timeAbsoluteMs: 980 })
  assertClose(result, 500 / 480)
})

test('getRelativeRateChange：命中但比例远超 1.11，钳到 max_allowable_rate_change', () => {
  // (1000-999)/(1000.5-999) = 1/1.5 ≈ 0.667——远低于 0.9，钳到下界；调一个会冲上界的例子：
  // (1000-0)/(500-0) = 2——远超 1.11，钳到 1.11。
  const result = getRelativeRateChange({ isHit: true, hitObjectEndTimeMs: 1000, precedingEndTimeMs: 0, timeAbsoluteMs: 500 })
  assert.equal(result, ADAPTIVE_MAX_RATE_CHANGE)
})

test('pushHitResult + updateTargetRate：一次性偏快命中，consistency=1，targetRate 按 1/7 权重挪向新平均值', () => {
  // 初始 state：8 格全 1，targetRate=1，speedChange=1。
  const state = createAdaptiveSpeedState(1)
  // 一次相对速率变化 1.05（玩家打得偏快）：nextRate = clamp(1.05*1, 0.4, 2.5) = 1.05。
  const { state: next, dequeuedRate } = pushHitResult(state, 1.05)
  assert.equal(dequeuedRate, 1)
  assert.deepEqual([...next.recentRates], [1, 1, 1, 1, 1, 1, 1, 1.05])
  // consistency：7 对相邻差里前 6 对是 0-0=0（符号 0），最后一对 1.05-1=0.05（符号 +1）⇒ consistency=1。
  // average = (7*1 + 1.05)/8 = 8.05/8 = 1.00625。
  // targetRate = lerp(1, 1.00625, |1|/7) = 1 + 0.00625 * (1/7)。
  const expectedTargetRate = 1 + 0.00625 * (1 / 7)
  assertClose(next.targetRate, expectedTargetRate)
  assert.equal(next.speedChange, 1) // push 不改 speedChange，只有 stepFrame 会改
})

test('revertHitResult：精确复原 recentRates（队列层面完全可逆）', () => {
  const state = createAdaptiveSpeedState(1)
  const { state: afterPush, dequeuedRate } = pushHitResult(state, 1.05)
  const reverted = revertHitResult(afterPush, dequeuedRate)
  assert.deepEqual([...reverted.recentRates], [...state.recentRates])
})

test('revertHitResult：targetRate 不一定精确复原到 push 之前的值——这是官方本身的行为，不是本文件的 bug', () => {
  // updateTargetRate 读的是"调用时刻的 targetRate"（此刻已经是 push 之后的值），revert 时
  // recentRates 全部变回 8 个 1，consistency=0 ⇒ weight=0 ⇒ lerp(x, 1, 0) = x 原样不变。
  // 也就是说 revert 后的 targetRate 等于 push 之后的 targetRate，而不是 push 之前的 1。
  const state = createAdaptiveSpeedState(1)
  const { state: afterPush, dequeuedRate } = pushHitResult(state, 1.05)
  const reverted = revertHitResult(afterPush, dequeuedRate)
  assertClose(reverted.targetRate, afterPush.targetRate)
  assert.notEqual(reverted.targetRate, state.targetRate)
})

test('pushHitResult：miss 场景，relativeRateChange=0.95 直接决定新入队值', () => {
  const state = createAdaptiveSpeedState(1)
  const relativeRateChange = getRelativeRateChange({ isHit: false, hitObjectEndTimeMs: 0, precedingEndTimeMs: 0, timeAbsoluteMs: 0 })
  const { state: next } = pushHitResult(state, relativeRateChange)
  assert.equal(next.recentRates[7], 0.95)
})

test('dampContinuously：elapsed = halfTime 时正好走完一半差距（damp base 固定 0.5）', () => {
  // Damp(start,final,0.5,exponent=1) = Lerp(start,final, 1-0.5^1) = Lerp(start,final,0.5)。
  assertClose(dampContinuously(1, 2, 50, 50), 1.5)
})

test('dampContinuously：elapsed = 0 时不移动', () => {
  assertClose(dampContinuously(1, 2, 50, 0), 1)
})

test('stepFrame：speedChange 按 dampContinuously 逐帧逼近刚算出的 targetRate', () => {
  const state = createAdaptiveSpeedState(1)
  const { state: afterPush } = pushHitResult(state, 1.05)
  const expectedTargetRate = 1 + 0.00625 * (1 / 7)
  // elapsed = halfTime = 50 ⇒ 走完一半差距。
  const stepped = stepFrame(afterPush, 50)
  const expectedSpeedChange = 1 + (expectedTargetRate - 1) * 0.5
  assertClose(stepped.speedChange, expectedSpeedChange)
})

test('stepFrame：钳位在 [0.4, 2.5] 内（复刻 BindableNumber 的自动区间约束）', () => {
  const wildState = { recentRates: Array(8).fill(1), targetRate: 999, speedChange: 1 }
  const stepped = stepFrame(wildState, 1_000_000) // 足够长的时间，几乎完全逼近 target
  assert.ok(stepped.speedChange <= 2.5)
})

test('applyAdaptiveSpeedRateForDifficulty：难度计算用 InitialRate，不用会变化的 speedChange', () => {
  assert.equal(applyAdaptiveSpeedRateForDifficulty(1.3), 1.3)
  assert.equal(applyAdaptiveSpeedRateForDifficulty(1.3, 1), 1.3)
})

test('computePrecedingEndTimes：三个物件依次结束，每个都映射到"前一个"结束时间', () => {
  const result = computePrecedingEndTimes([
    { hitObject: 'a', endTimeMs: 500 },
    { hitObject: 'b', endTimeMs: 1000 },
    { hitObject: 'c', endTimeMs: 1500 },
  ])
  assert.equal(result.has('a'), false, '最早结束的物件没有"前一个"，不应该出现在结果里')
  assert.equal(result.get('b'), 500)
  assert.equal(result.get('c'), 1000)
})

test('computePrecedingEndTimes：结束时间相同的物件共享同一个"前一个不同结束时间"（Distinct 语义）', () => {
  const result = computePrecedingEndTimes([
    { hitObject: 'a', endTimeMs: 500 },
    { hitObject: 'b', endTimeMs: 1000 }, // 与 c 同时结束
    { hitObject: 'c', endTimeMs: 1000 },
    { hitObject: 'd', endTimeMs: 1500 },
  ])
  assert.equal(result.get('b'), 500)
  assert.equal(result.get('c'), 500) // 不是 1000（那是它自己的结束时间，Distinct 之后被排除）
  assert.equal(result.get('d'), 1000)
})

test('computePrecedingEndTimes：空输入返回空 Map，不抛错', () => {
  assert.equal(computePrecedingEndTimes([]).size, 0)
})
