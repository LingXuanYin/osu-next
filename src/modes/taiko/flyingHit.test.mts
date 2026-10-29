// 18b 块 B7 单测（flyingHit.ts）：鼓卷 tick 命中时生成的飞出小音符（D341）。
//
// **预期值纪律**：起点、类型与大小的出处见 flyingHit.ts 头注释（JudgementResult.cs:45、DrumRollTick.cs:28、:39，
// DrawableDrumRollTick.cs:90，DrawableHit.cs:79，TaikoStrongableHitObject.cs:20、:25，UI/DrumRollHitContainer.cs:24）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SIZE, DEFAULT_STRONG_SIZE, flyingHitAlive, flyingHitShouldSpawn, flyingHitSizeRatio, flyingHitStartMs, flyingHitTransformAt, flyingHitType, type FlyingHitSource } from './flyingHit.ts'

const EPS = 1e-6

function near(actual: number, expected: number, msg: string): void {
  assert.ok(Math.abs(actual - expected) < EPS, `${msg}：实际 ${actual}，期望 ${expected}`)
}

/** tick 于 1000，判定于 1010，判定窗口 40（TickSpacing / 2），普通，按的是咚。 */
const TICK: FlyingHitSource = {
  tickTimeMs: 1000,
  tickJudgedAtMs: 1010,
  tickHitWindowMs: 40,
  isStrong: false,
  pressType: 'centre',
}

test('起始时刻 = tick 时刻 + 判定偏移，偏移夹到 tick 的判定窗口内（JudgementResult.cs:45；DrumRollTick.cs:28、:39）', () => {
  assert.equal(flyingHitStartMs(TICK), 1010, '偏移 10 在窗口内')
  assert.equal(flyingHitStartMs({ ...TICK, tickJudgedAtMs: 1050 }), 1040, '偏移 50 夹到窗口 40')
  assert.equal(flyingHitStartMs({ ...TICK, tickJudgedAtMs: 990 }), 990, '早按的负偏移不夹下限')
})

test('类型跟按下的键（DrawableDrumRollTick.cs:90），不跟 tick 自己的类型', () => {
  assert.equal(flyingHitType({ ...TICK, pressType: 'rim' }), 'rim')
  assert.equal(flyingHitType(TICK), 'centre')
})

test('大小跟 IsStrong：普通 0.475，强击 0.475 × (1/0.65)（DrawableHit.cs:79；TaikoHitObject.cs:17；TaikoStrongableHitObject.cs:20、:25）', () => {
  near(flyingHitSizeRatio(false), 0.475, '普通 DEFAULT_SIZE')
  near(flyingHitSizeRatio(true), 0.475 / 0.65, '强击 DEFAULT_STRONG_SIZE')
  near(DEFAULT_SIZE, 0.475, '常量 DEFAULT_SIZE')
  near(DEFAULT_STRONG_SIZE, 0.475 / 0.65, '常量 DEFAULT_STRONG_SIZE')
})

test('只有命中 tick 才生成，且命中动画开着才生成（UI/TaikoPlayfield.cs:307-312；fetched-fc819e0 TaikoPlayfield.cs:340）', () => {
  assert.equal(flyingHitShouldSpawn(true, true), true)
  assert.equal(flyingHitShouldSpawn(true, false), false, '命中动画关掉时不生成（裁定 1）')
  assert.equal(flyingHitShouldSpawn(false, true), false, '漏判 tick 不生成')
})

test('回退到起始时刻或之前就移除（UI/DrumRollHitContainer.cs:24：Time.Current <= StartTime 删除）', () => {
  assert.equal(flyingHitAlive(1009, 1010), false)
  assert.equal(flyingHitAlive(1010, 1010), false, '恰好在起始时刻也删')
  assert.equal(flyingHitAlive(1011, 1010), true)
})

test('飞出音符的动作走命中曲线：起点 1010、t = 1060（τ = 50）与 hitTransform 的 τ = 50 一致', () => {
  // alpha = 1 − 50/800 = 0.9375；offset = −200 · OutQuad(50/300) = −61.111111；scale = 1 − 0.2 · OutQuad(50/600) = 0.968055556。
  const at = flyingHitTransformAt(TICK, { rateAdjusted: true, rate: 1, trackTimeMs: 1060 })
  near(at.alpha, 0.9375, 'alpha')
  near(at.offsetUnits, -61.111111, 'offset')
  near(at.scale, 0.968055556, 'scale')
})
