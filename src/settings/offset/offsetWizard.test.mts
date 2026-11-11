// 节拍器敲击向导的敲击分析单测（09b 甲段）。官方没有向导（票面更正 1），所以这里的期望全部来自票面裁定 3 的规则，
// 手算写在注释里；期望值是字面量。BPM 120：周期 500 ms，半拍 250 ms；预热 4 拍；采满 16 次；少于 6 次不给结果。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeWizardTaps,
  WIZARD_BEAT_PERIOD_MS,
  WIZARD_BPM,
  WIZARD_MAX_ABS_ERROR_MS,
  WIZARD_MIN_VALID_TAPS,
  WIZARD_TARGET_TAPS,
  WIZARD_WARMUP_BEATS,
  wizardBeatTimesMs,
  type WizardOutcome,
} from './offsetWizard.ts'

/** 取出成功的结果；不是成功就让测试失败并带上原因。 */
function expectOk(outcome: WizardOutcome): Extract<WizardOutcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`应该给结果，实际不给：${outcome.reason}（有效 ${outcome.validTapCount} 次）`)
  return outcome
}

/** 第 k 拍的时刻 + err：按键相对第 k 拍晚 err 毫秒。 */
function tapOn(beats: readonly number[], k: number, err: number): number {
  return beats[k] + err
}

test('常量：120 BPM → 周期 500 ms，半拍 250 ms；预热 4 拍，采满 16 次，少于 6 次不给结果', () => {
  assert.equal(WIZARD_BPM, 120)
  assert.equal(WIZARD_BEAT_PERIOD_MS, 500)
  assert.equal(WIZARD_MAX_ABS_ERROR_MS, 250)
  assert.equal(WIZARD_WARMUP_BEATS, 4)
  assert.equal(WIZARD_TARGET_TAPS, 16)
  assert.equal(WIZARD_MIN_VALID_TAPS, 6)
})

test('拍的时刻：按 120 BPM 等距；count=4 → [0,500,1000,1500]；从 100 起 count=3 → [100,600,1100]；count=0 → []', () => {
  assert.deepEqual(wizardBeatTimesMs(4), [0, 500, 1000, 1500])
  assert.deepEqual(wizardBeatTimesMs(3, 100), [100, 600, 1100])
  assert.deepEqual(wizardBeatTimesMs(0), [])
})

test('误差全是 +7 → 结果 -7（o=0）：第 4 拍之后的 16 次按键都是晚 7 ms', () => {
  const beats = wizardBeatTimesMs(20)
  const taps = Array.from({ length: 16 }, (_, i) => tapOn(beats, 4 + i, 7))
  const out = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 0 }))
  assert.equal(out.suggestedOffsetMs, -7)
  assert.equal(out.medianErrorMs, 7)
  assert.equal(out.errorsMs.length, 16)
})

test('一次 +200（200 < 250，不丢）：15 次 +7 加上一次 +200 → 16 次有效，中位数仍是 7（平均会是 17.3），结果 -7', () => {
  const beats = wizardBeatTimesMs(20)
  const taps = [...Array.from({ length: 15 }, (_, i) => tapOn(beats, 4 + i, 7)), tapOn(beats, 19, 200)]
  const out = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 0 }))
  assert.equal(out.errorsMs.length, 16)
  assert.ok(out.errorsMs.includes(200))
  assert.equal(out.medianErrorMs, 7)
  assert.equal(out.suggestedOffsetMs, -7)
})

test('半拍边界：距最后一拍 +250 的按键保留（恰好不超过），+300 丢掉，+200 保留', () => {
  // 12 拍：0..5500 ms。前面 6 次有效（第 4..9 拍的 +7）。
  const beats = wizardBeatTimesMs(12)
  const base = Array.from({ length: 6 }, (_, i) => tapOn(beats, 4 + i, 7))
  const count = (extra: number[]) =>
    expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: [...base, ...extra], currentOffsetMs: 0 })).errorsMs.length
  assert.equal(count([5750]), 7) // 5500 + 250：保留
  assert.equal(count([5700]), 7) // 5500 + 200：保留
  assert.equal(count([5800]), 6) // 5500 + 300：丢掉
  assert.equal(count([-300]), 6) // 第 0 拍前 300：丢掉
})

test('有效 5 次不给结果、6 次给：拍 4..8 共 5 次 → 不给（validTapCount=5）；再加拍 9 → 给', () => {
  const beats = wizardBeatTimesMs(20)
  const five = Array.from({ length: 5 }, (_, i) => tapOn(beats, 4 + i, 7))
  const none = analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: five, currentOffsetMs: 0 })
  assert.deepEqual(none, { ok: false, reason: 'too-few-valid-taps', validTapCount: 5 })

  const six = [...five, tapOn(beats, 9, 7)]
  const out = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: six, currentOffsetMs: 0 }))
  assert.equal(out.errorsMs.length, 6)
  assert.equal(out.suggestedOffsetMs, -7)
})

test('预热 4 拍不计：第 0..3 拍各 2 次 +100（共 8 次）不计，拍 4..11 的 8 次 +7 计入 → 结果 -7（若预热计入，中位数会是 53.5）', () => {
  const beats = wizardBeatTimesMs(20)
  const warm = [0, 1, 2, 3].flatMap((k) => [tapOn(beats, k, 100), tapOn(beats, k, 100)])
  const real = Array.from({ length: 8 }, (_, i) => tapOn(beats, 4 + i, 7))
  const out = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: [...warm, ...real], currentOffsetMs: 0 }))
  assert.equal(out.errorsMs.length, 8)
  assert.equal(out.medianErrorMs, 7)
  assert.equal(out.suggestedOffsetMs, -7)
})

test('采满 16 次就停：拍 4..19 的 16 次 +7，之后又来的 16 次不计，validTapCount 是 16', () => {
  const beats = wizardBeatTimesMs(20)
  const first = Array.from({ length: 16 }, (_, i) => tapOn(beats, 4 + i, 7))
  const again = Array.from({ length: 16 }, (_, i) => tapOn(beats, 4 + i, 7))
  const out = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: [...first, ...again], currentOffsetMs: 0 }))
  assert.equal(out.errorsMs.length, 16)
})

test('偶数个取中间两个的平均：6 次 +7、+7、+7、+8、+8、+8 → 中位数 7.5；o=0 → round_half_even(-7.5) = -8；o=20 → round_half_even(12.5) = 12', () => {
  const beats = wizardBeatTimesMs(20)
  const taps = [tapOn(beats, 4, 7), tapOn(beats, 5, 7), tapOn(beats, 6, 7), tapOn(beats, 7, 8), tapOn(beats, 8, 8), tapOn(beats, 9, 8)]
  const at0 = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 0 }))
  assert.equal(at0.medianErrorMs, 7.5)
  assert.equal(at0.suggestedOffsetMs, -8)
  const at20 = expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 20 }))
  assert.equal(at20.suggestedOffsetMs, 12)
})

test('结果夹到 [-500, 500]：o=-500、误差 +7 → -500；o=500、误差 -7 → 500', () => {
  const beats = wizardBeatTimesMs(20)
  const late = Array.from({ length: 6 }, (_, i) => tapOn(beats, 4 + i, 7))
  const early = Array.from({ length: 6 }, (_, i) => tapOn(beats, 4 + i, -7))
  assert.equal(expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: late, currentOffsetMs: -500 })).suggestedOffsetMs, -500)
  assert.equal(expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: early, currentOffsetMs: 500 })).suggestedOffsetMs, 500)
})

test('o=20、误差全是 +7 → 结果 13（o − 中位数）', () => {
  const beats = wizardBeatTimesMs(20)
  const taps = Array.from({ length: 6 }, (_, i) => tapOn(beats, 4 + i, 7))
  assert.equal(expectOk(analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 20 })).suggestedOffsetMs, 13)
})

test('没有拍：validTapCount 为 0，不给结果', () => {
  assert.deepEqual(analyzeWizardTaps({ beatTimesMs: [], tapTimesMs: [1, 2, 3], currentOffsetMs: 0 }), {
    ok: false,
    reason: 'too-few-valid-taps',
    validTapCount: 0,
  })
})

test('按键顺序无关：倒序给的按键得到同一个结果（先排序）', () => {
  const beats = wizardBeatTimesMs(20)
  const taps = Array.from({ length: 16 }, (_, i) => tapOn(beats, 4 + i, 7))
  const reversed = [...taps].reverse()
  assert.deepEqual(
    analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: reversed, currentOffsetMs: 0 }),
    analyzeWizardTaps({ beatTimesMs: beats, tapTimesMs: taps, currentOffsetMs: 0 }),
  )
})
