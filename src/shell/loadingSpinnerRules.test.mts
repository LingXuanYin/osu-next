// 16b S1 U8（加载指示）：盒子边长三段、自转周期、按拍分段旋转的步长规则、出现与消失的数值。
// 断言的是 `LoadingSpinner.cs` / `LoadingLayer.cs:87` 上的数，不是实现里的代码路径。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BOX_MAX,
  BOX_MIN,
  MIN_STEP_BEAT_MS,
  SPIN_DURATION_MS,
  TRANSITION_DURATION_MS,
  boxSize,
  nextStepTarget,
  popInAt,
  popOutAt,
  shouldStepOnBeat,
  spinnerTurnAt,
  stepPlan,
  stepRotationAt,
  targetRotationOnPopIn,
} from './loadingSpinnerRules.ts'

function near(actual: number, expected: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} 期望 ${expected}，实际 ${actual}`)
}

// ---- 常量（出处见 loadingSpinnerRules.ts 文件头） ----

test('常量：自转 3150 ms、过渡 500 ms、盒子 20..80、系数 0.25、拍长下限 600', () => {
  assert.equal(SPIN_DURATION_MS, 3150)
  assert.equal(TRANSITION_DURATION_MS, 500)
  assert.equal(BOX_MIN, 20)
  assert.equal(BOX_MAX, 80)
  assert.equal(MIN_STEP_BEAT_MS, 600)
})

// ---- 盒子边长（LoadingLayer.cs:87） ----

test('boxSize：下限段，短边 × 0.25 不足 20 时取 20', () => {
  assert.equal(boxSize(40, 100), 20) // 40 × 0.25 = 10
  assert.equal(boxSize(80, 80), 20) // 恰好 20
})

test('boxSize：中段，短边 × 0.25 原样返回', () => {
  assert.equal(boxSize(200, 160), 40) // 160 × 0.25
  assert.equal(boxSize(400, 300), 75) // 300 × 0.25
})

test('boxSize：上限段，短边 × 0.25 超过 80 时取 80', () => {
  assert.equal(boxSize(1000, 1000), 80)
  assert.equal(boxSize(320, 9999), 80) // 320 × 0.25 = 80，恰好上限
})

test('boxSize：NaN 取下限，不让 NaN 流进样式', () => {
  assert.equal(boxSize(Number.NaN, 100), 20)
})

// ---- 持续自转（LoadingSpinner.cs:42,151） ----

test('spinnerTurnAt：0、1575（半圈）、3150（回到 0）', () => {
  near(spinnerTurnAt(0), 0)
  near(spinnerTurnAt(1575), 0.5)
  near(spinnerTurnAt(3150), 0)
  near(spinnerTurnAt(787.5), 0.25)
})

test('spinnerTurnAt：负的时间按周期归位到 [0,1)', () => {
  near(spinnerTurnAt(-1575), 0.5)
  const turn = spinnerTurnAt(-1)
  assert.ok(turn >= 0 && turn < 1, `负时间的圈内进度必须在 [0,1)，实际 ${turn}`)
})

// ---- 分段旋转的拍规则（LoadingSpinner.cs:215-236） ----

test('stepPlan(1000)：拍长已经 ≥ 600，不翻倍，每拍都动，提前量 1000/3', () => {
  const plan = stepPlan(1000)
  near(plan.stepLengthMs, 1000)
  assert.equal(plan.beatsPerStep, 1)
  near(plan.earlyActivationMs, 1000 / 3)
})

test('stepPlan(400)：翻倍一次到 800，隔一拍动一次', () => {
  const plan = stepPlan(400)
  near(plan.stepLengthMs, 800)
  assert.equal(plan.beatsPerStep, 2)
  near(plan.earlyActivationMs, 800 / 3)
})

test('stepPlan(250)：翻倍两次到 1000，每四拍动一次', () => {
  const plan = stepPlan(250)
  near(plan.stepLengthMs, 1000)
  assert.equal(plan.beatsPerStep, 4)
  near(plan.earlyActivationMs, 1000 / 3)
})

test('stepPlan 边界：599 翻倍到 1198（隔一拍）；600 不翻倍（严格小于才翻）', () => {
  assert.equal(stepPlan(599).beatsPerStep, 2)
  assert.equal(stepPlan(600).beatsPerStep, 1)
  near(stepPlan(600).stepLengthMs, 600)
})

test('stepPlan：非正或非有限的拍长退回 1000 并正常结束（不死循环）', () => {
  assert.equal(stepPlan(0).stepLengthMs, 1000)
  assert.equal(stepPlan(-300).stepLengthMs, 1000)
  assert.equal(stepPlan(Number.NaN).stepLengthMs, 1000)
  assert.equal(stepPlan(Number.POSITIVE_INFINITY).stepLengthMs, 1000)
})

test('shouldStepOnBeat：每 beatsPerStep 拍触发一次，负的拍序号也正确', () => {
  assert.equal(shouldStepOnBeat(0, 2), true)
  assert.equal(shouldStepOnBeat(1, 2), false)
  assert.equal(shouldStepOnBeat(2, 2), true)
  assert.equal(shouldStepOnBeat(-2, 2), true)
  assert.equal(shouldStepOnBeat(-1, 2), false)
  assert.equal(shouldStepOnBeat(7, 1), true)
  assert.equal(shouldStepOnBeat(3, 4), false)
})

test('每次触发 +90°，目标累计（LoadingSpinner.cs:200）', () => {
  assert.equal(nextStepTarget(0), 90)
  assert.equal(nextStepTarget(nextStepTarget(nextStepTarget(0))), 270)
})

test('stepRotationAt：InOutQuart，起点 0、中点 45（90° 的一半，InOutQuart(0.5)=0.5）、终点 90', () => {
  near(stepRotationAt(0, 800, 0, 90), 0)
  near(stepRotationAt(400, 800, 0, 90), 45)
  near(stepRotationAt(800, 800, 0, 90), 90)
  near(stepRotationAt(2000, 800, 0, 90), 90, '超过步长时保持终点')
})

test('stepRotationAt：InOutQuart 在 1/4 处是 8·t⁴ = 0.03125，不是线性的 0.25', () => {
  near(stepRotationAt(200, 800, 0, 90), 90 * 0.03125)
})

test('stepRotationAt：从上一次的目标角度起步（不是从 0）', () => {
  near(stepRotationAt(0, 800, 90, 180), 90)
  near(stepRotationAt(800, 800, 90, 180), 180)
})

test('stepRotationAt：步长为 0 或负数时直接到终点，不除零', () => {
  near(stepRotationAt(10, 0, 0, 90), 90)
})

test('PopIn 时累计旋转：当前 alpha 低于 0.5 清零，否则保留（LoadingSpinner.cs:176-181）', () => {
  assert.equal(targetRotationOnPopIn(270, 0.2), 0)
  assert.equal(targetRotationOnPopIn(270, 0.49), 0)
  assert.equal(targetRotationOnPopIn(270, 0.6), 270)
})

// ---- 出现与消失（LoadingSpinner.cs:174-196） ----

test('popInAt：alpha 在 0 时 t=0 为 0，50 ms 时到 0.01，550 ms 时到 1', () => {
  near(popInAt(0, 0, 0.6).alpha, 0)
  near(popInAt(50, 0, 0.6).alpha, 0.01)
  near(popInAt(550, 0, 0.6).alpha, 1)
})

test('popInAt：前 50 ms 是线性的（25 ms 时为 0.005），之后 500 ms OutQuint', () => {
  near(popInAt(25, 0, 0.6).alpha, 0.005)
  near(popInAt(300, 0, 0.6).alpha, 0.01 + 0.99 * (1 - Math.pow(1 - 250 / 500, 5)))
})

test('popInAt：缩放 500 ms OutQuint 到 1，从当前值起步', () => {
  near(popInAt(0, 0, 0.6).scale, 0.6)
  near(popInAt(550, 0, 0.6).scale, 1)
  near(popInAt(250, 0, 0.6).scale, 0.6 + 0.4 * (1 - Math.pow(0.5, 5)))
})

test('popInAt：从半透明出现时，50 ms 内从当前值线性压到 0.01（不是跳到 0）', () => {
  near(popInAt(0, 0.6, 1).alpha, 0.6)
  near(popInAt(50, 0.6, 1).alpha, 0.01)
})

test('popOutAt：缩放 500 ms OutQuint 到 0.6；alpha 250 ms OutQuint 到 0', () => {
  near(popOutAt(250, 1, 1).alpha, 0, 'alpha 在 250 ms 恰好为 0')
  near(popOutAt(500, 1, 1).scale, 0.6, '缩放在 500 ms 恰好为 0.6')
})

test('popOutAt：250 ms 时缩放还没到 0.6（两个量的时长不同）', () => {
  const at250 = popOutAt(250, 1, 1)
  near(at250.alpha, 0)
  near(at250.scale, 1 + (0.6 - 1) * (1 - Math.pow(0.5, 5)), 'scale@250')
  assert.ok(at250.scale > 0.6)
})

test('popOutAt：alpha 的 OutQuint 在 125 ms 处是 1 - 0.5^5', () => {
  near(popOutAt(125, 1, 1).alpha, 1 - (1 - Math.pow(0.5, 5)))
})

test('过渡时长常量：PopOut 的 alpha 时长是 TRANSITION_DURATION / 2 = 250', () => {
  assert.equal(TRANSITION_DURATION_MS / 2, 250)
  near(popOutAt(250, 1, 1).alpha, 0)
  assert.ok(popOutAt(249, 1, 1).alpha > 0)
})
