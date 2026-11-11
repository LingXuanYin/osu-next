// logo 自身的两条小规则（seam：`impactTriggerAt`、`impactFrameAt`、`amplitudeAdjust`、`nextRipple`、`rippleFrameAt`）。
// 期望值是闭式：Impact 的透明度是 FadeOutFromOne(250, In)，In = p²（framework DefaultEasingFunction.cs:46-48）；
// ripple 的缩放与透明度都是 OutQuint 1 - (1-p)^5（OsuLogo.cs:328-329）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  amplitudeAdjust,
  impactFrameAt,
  impactTriggerAt,
  nextRipple,
  rippleFrameAt,
} from './logoPulse.ts'
import type { RippleBeat } from './logoPulse.ts'

const outQuint = (p: number) => 1 - (1 - p) ** 5

// ---------- Impact 的触发 ----------

test('Impact 触发：Initial → TopLevel 且 logo 缩放 > 0.6，在状态切换后 200 ms 触发（ButtonSystem.cs:491、:498-505）', () => {
  assert.equal(impactTriggerAt(1000, 'Initial', 'TopLevel', 1), 1200)
})

test('Impact 触发：进入 Play 分支（同一个 case）也触发；缩放 0.8 也够', () => {
  assert.equal(impactTriggerAt(500, 'Initial', 'Play', 0.8), 700)
})

test('Impact 不触发：缩放正好 0.6 不触发（条件是严格大于）', () => {
  assert.equal(impactTriggerAt(1000, 'Initial', 'TopLevel', 0.6), null)
})

test('Impact 不触发：缩放 0.61 触发（边界的另一侧）', () => {
  assert.equal(impactTriggerAt(1000, 'Initial', 'TopLevel', 0.61), 1200)
})

test('Impact 不触发：上一个状态不是 Initial（TopLevel → Play，ButtonSystem.cs:508 的 default 分支）', () => {
  assert.equal(impactTriggerAt(1000, 'TopLevel', 'Play', 1), null)
})

test('Impact 不触发：新状态不在 TopLevel/Play 分支里（EnteringMode、Initial 自身）', () => {
  assert.equal(impactTriggerAt(1000, 'Initial', 'EnteringMode', 1), null)
  assert.equal(impactTriggerAt(1000, 'Initial', 'Initial', 1), null)
})

// ---------- Impact 的帧 ----------

test('Impact 未触发（null）或未到 200 ms：环不可见（alpha 0）', () => {
  assert.equal(impactFrameAt(null, 5000).alpha, 0)
  assert.equal(impactFrameAt(1200, 1199).alpha, 0)
})

test('Impact 起点：alpha 1、缩放 0.94（ScaleTo(SCALE_ADJUST) 瞬时，OsuLogo.cs:431-432）', () => {
  const f = impactFrameAt(1200, 1200)
  assert.equal(f.alpha, 1)
  assert.equal(f.scale, 0.94)
})

test('Impact 中点 125 ms：alpha 按 In 为 0.75（线性会是 0.5，In = p²），缩放线性为 1.03', () => {
  const f = impactFrameAt(1200, 1325)
  assert.ok(Math.abs(f.alpha - (1 - 0.5 * 0.5)) < 1e-9, `alpha 应为 0.75，实际 ${f.alpha}`)
  assert.ok(Math.abs(f.scale - 1.03) < 1e-9, `scale 应为 1.03，实际 ${f.scale}`)
})

test('Impact 终点 250 ms：alpha 0、缩放 1.12；之后保持终值', () => {
  for (const t of [1450, 2000]) {
    const f = impactFrameAt(1200, t)
    assert.equal(f.alpha, 0, `t=${t} alpha`)
    assert.ok(Math.abs(f.scale - 1.12) < 1e-9, `t=${t} scale 实际 ${f.scale}`)
  }
})

// ---------- ripple 的振幅与触发 ----------

test('振幅：amplitudeAdjust = min(1, 0.4 + 最大振幅)（OsuLogo.cs:299）', () => {
  assert.equal(amplitudeAdjust(0), 0.4)
  assert.ok(Math.abs(amplitudeAdjust(0.3) - 0.7) < 1e-9)
  assert.equal(amplitudeAdjust(0.9), 1)
})

test('ripple 只在拍上发：非拍的 tick 不创造 ripple，也不改动在飞的 ripple', () => {
  assert.equal(nextRipple(null, { kind: 'frame', nowMs: 500 }), null)
  const beat: RippleBeat = { atMs: 1000, beatLengthMs: 500, amplitude: 0.9 }
  assert.equal(nextRipple(beat, { kind: 'frame', nowMs: 1100 }), beat)
})

test('ripple 在拍上发：拍事件产生新的 ripple；新拍替换在飞的旧 ripple（ClearTransforms，OsuLogo.cs:325）', () => {
  const beat: RippleBeat = { atMs: 1000, beatLengthMs: 500, amplitude: 0.9 }
  assert.equal(nextRipple(null, { kind: 'beat', beat }), beat)
  const later: RippleBeat = { atMs: 1500, beatLengthMs: 500, amplitude: 0.5 }
  assert.equal(nextRipple(beat, { kind: 'beat', beat: later }), later)
})

// ---------- ripple 的帧（amplitude 0.9，beatLength 500，基准缩放 2）----------

const beat: RippleBeat = { atMs: 1000, beatLengthMs: 500, amplitude: 0.9 }

test('ripple 没有 beat 或未到拍：alpha 0，缩放为基准', () => {
  assert.deepEqual(rippleFrameAt(null, 1200, 2), { alpha: 0, scale: 2 })
  assert.deepEqual(rippleFrameAt(beat, 999, 2), { alpha: 0, scale: 2 })
})

test('ripple 拍点：alpha 0.15·amp（FadeTo 瞬时），缩放为基准（OsuLogo.cs:329）', () => {
  const f = rippleFrameAt(beat, 1000, 2)
  assert.ok(Math.abs(f.alpha - 0.15 * 0.9) < 1e-9, `alpha 应为 0.135，实际 ${f.alpha}`)
  assert.equal(f.scale, 2)
})

test('ripple 中点 250 ms：alpha = 0.15·amp·(1-OutQuint(0.5))，缩放 = 基准·(1 + 0.04·amp·OutQuint(0.5))', () => {
  const f = rippleFrameAt(beat, 1250, 2)
  const k = outQuint(0.5)
  assert.ok(Math.abs(f.alpha - 0.15 * 0.9 * (1 - k)) < 1e-9, `alpha 实际 ${f.alpha}`)
  assert.ok(Math.abs(f.scale - 2 * (1 + 0.04 * 0.9 * k)) < 1e-9, `scale 实际 ${f.scale}`)
})

test('ripple 结束：一个 beatLength 之后 alpha 0，缩放停在 基准·(1 + 0.04·amp)', () => {
  const f = rippleFrameAt(beat, 1500, 2)
  assert.equal(f.alpha, 0)
  assert.ok(Math.abs(f.scale - 2 * (1 + 0.04 * 0.9)) < 1e-9, `scale 实际 ${f.scale}`)
  assert.deepEqual(rippleFrameAt(beat, 9000, 2), f)
})
