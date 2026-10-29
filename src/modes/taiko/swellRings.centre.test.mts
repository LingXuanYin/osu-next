// 18g（D245）：摇铃中心圆旋转的纯函数单测（`swellRings.ts`）。
//
// **测的是哪一层**：纯函数，不碰 Pixi。目标值与阻尼一步的期望值由官方公式与引擎的 `dampContinuously` 直接算出，不手抄结果。
// 官方出处：`DefaultSwell.cs:145-146`：`centreCircle.Rotation = DampContinuously(当前, completion × Duration / 8, 500, |Time.Elapsed|)`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dampContinuously } from '../../engine/clockInterpolation.ts'
import { advanceSwellCentreRotation, swellCentreRotationTargetDeg, SWELL_CENTRE_ROTATION_HALF_LIFE_MS } from './swellRings.ts'

const DURATION_MS = 2000

test('18g（D245）：中心圆旋转的目标值对 completion 取 0、0.5、1 时为 0、Duration/16、Duration/8（度）', () => {
  assert.equal(swellCentreRotationTargetDeg(0, DURATION_MS), 0)
  assert.equal(swellCentreRotationTargetDeg(0.5, DURATION_MS), (DURATION_MS * 0.5) / 8)
  assert.equal(swellCentreRotationTargetDeg(1, DURATION_MS), DURATION_MS / 8)
  assert.equal(swellCentreRotationTargetDeg(1, DURATION_MS), 250, '2000 ms 的摇铃满进度时目标是 250 度')
})

test('18g（D245）：半衰期是 500 ms（DefaultSwell.cs:145-146 的常数）', () => {
  assert.equal(SWELL_CENTRE_ROTATION_HALF_LIFE_MS, 500)
})

test('18g（D245）：阻尼一步的结果等于 dampContinuously(当前角度, 目标, 500, 帧间增量)', () => {
  const current = 37
  const completion = 0.7
  const deltaMs = 16
  const target = swellCentreRotationTargetDeg(completion, DURATION_MS)
  assert.equal(
    advanceSwellCentreRotation(current, completion, DURATION_MS, deltaMs),
    dampContinuously(current, target, 500, deltaMs),
  )
})

test('18g（D245）：经过 500 ms（一个半衰期）从 0 出发，角度到目标的一半', () => {
  const target = swellCentreRotationTargetDeg(1, DURATION_MS)
  const after500 = advanceSwellCentreRotation(0, 1, DURATION_MS, 500)
  assert.ok(Math.abs(after500 - target / 2) < 1e-9, `500 ms 后应为目标的一半 ${target / 2}，实际 ${after500}`)
  assert.equal(after500, dampContinuously(0, target, 500, 500))
})

test('18g（D245）：两段各 500 ms 与一段 1000 ms 的阻尼结果一致（阻尼按时间累加，与切分无关）', () => {
  const target = swellCentreRotationTargetDeg(1, DURATION_MS)
  const twoSteps = advanceSwellCentreRotation(advanceSwellCentreRotation(0, 1, DURATION_MS, 500), 1, DURATION_MS, 500)
  // 期望值用模块里的半衰期常量：这条测的是分段相加的性质，与半衰期取什么值无关（半衰期被改时它不应因此变红）。
  const oneStep = dampContinuously(0, target, SWELL_CENTRE_ROTATION_HALF_LIFE_MS, 1000)
  assert.ok(Math.abs(twoSteps - oneStep) < 1e-9, `两段 ${twoSteps} 应等于一段 ${oneStep}`)
})

test('18g（D245）：暂停（帧间增量为 0）时角度原样保留，不随目标移动', () => {
  assert.equal(advanceSwellCentreRotation(37, 0.7, DURATION_MS, 0), 37)
  assert.equal(advanceSwellCentreRotation(37, 1, DURATION_MS, 0), 37)
})

test('18g（D245）：回退（增量为负）直接到目标，与扩张环同一条规则', () => {
  assert.equal(advanceSwellCentreRotation(37, 0.7, DURATION_MS, -16), swellCentreRotationTargetDeg(0.7, DURATION_MS))
})
