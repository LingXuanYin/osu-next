// 17f：内置转盘（Argon）的逐帧动画与时间线（纯函数、纯状态机，不碰 Pixi）。
//
// 期望值是手算的字面数（式子写在注释里，来自官方源码的公式，不 import 被测模块的常数来算）。
// 出处（`pinned-b11b274d`，`osu.Game.Rulesets.Osu/Skinning/Argon/`，逐行核过）：
//   环弧 `ArgonSpinnerRingArc.cs:17-20`（0.31 / 0.50 / 0.02）、`:45-50`（`DampContinuously(…, 40)`，目标 0.50 与 0.02 × 2.2）；
//   进度弧 `ArgonSpinnerProgressArc.cs:16-17`（0.15 / 0.12）、`:64-72`（背景 `Progress >= 1 ? 0 : 1`；填充透明度与弧长 `DampContinuously(…, 40)`）；
//   圆盘 `ArgonSpinnerDisc.cs:25-30`（0.2 / 0.4、80 / 40）、`:185-215`（追踪插值 `Damp(…, 0.985, |ElapsedFrameTime|)`、完成后的闪、缩放 `Lerp`）、`:221-262`（出现 / 结束时间线）；
//   `osu.Framework/Utils/Interpolation.cs:27-33`（`Damp` = `Lerp(start, final, 1 − base^exponent)`）、`:47-51`（`DampContinuously` = `Damp(…, 0.5, elapsed / halfTime)`）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ArgonSpinnerAnimator,
  argonBonusCounterAt,
  argonBonusScore,
  argonCentreScaleAt,
  argonDiscScaleAt,
  argonTicksRotationDeg,
  type ArgonSpinnerFrameInput,
} from './osuArgonSpinner.ts'

function near(actual: number, expected: number, eps = 1e-9, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message ?? ''} 实际 ${actual}，期望 ${expected}（容差 ${eps}）`)
}

const IDLE: ArgonSpinnerFrameInput = { progress: 0, tracking: false, complete: false, wholeRotations: 0 }

test('环弧：未完成停在 0.31 / 0.02；完成度到 1 后向 0.50 / 0.044 按 DampContinuously(40) 逐帧逼近，不是跳变', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  near(a.ringFill, 0.31)
  near(a.ringInnerRadius, 0.02)

  // 半衰期 40 ms：dt = 40 → 因子 1 − 0.5^1 = 0.5。
  const done: ArgonSpinnerFrameInput = { progress: 1, tracking: false, complete: false, wholeRotations: 0 }
  a.step(40, done)
  near(a.ringFill, 0.405, 1e-12, '弧长 0.31 + (0.50 − 0.31) × 0.5')
  near(a.ringInnerRadius, 0.032, 1e-12, '内径 0.02 + (0.044 − 0.02) × 0.5')
  a.step(80, done)
  near(a.ringFill, 0.4525, 1e-12)
  near(a.ringInnerRadius, 0.038, 1e-12)

  // 单帧 16 ms：因子 1 − 0.5^(16/40) = 0.242141716744801。
  const b = new ArgonSpinnerAnimator()
  b.reset(0)
  b.step(0, IDLE)
  b.step(16, done)
  near(b.ringFill, 0.3560069261815122, 1e-12)
  near(b.ringInnerRadius, 0.025811401201875223, 1e-12)
})

test('环弧：完成后逐帧单调逼近目标，且永不越过（不是跳变）', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  const done: ArgonSpinnerFrameInput = { progress: 1, tracking: false, complete: false, wholeRotations: 0 }
  let prevFill = a.ringFill
  let prevInner = a.ringInnerRadius
  for (let t = 16; t <= 16 * 60; t += 16) {
    a.step(t, done)
    assert.ok(a.ringFill > prevFill && a.ringFill < 0.5 + 1e-12, `弧长在 t=${t} 应严格增长且不越过 0.50`)
    assert.ok(a.ringInnerRadius > prevInner && a.ringInnerRadius < 0.044 + 1e-12, `内径在 t=${t} 应严格增长且不越过 0.044`)
    prevFill = a.ringFill
    prevInner = a.ringInnerRadius
  }
  near(a.ringFill, 0.5, 1e-6, '60 帧后收敛到 0.50')
  near(a.ringInnerRadius, 0.044, 1e-6, '60 帧后收敛到 0.044')
})

test('进度弧：背景在完成度到 1 时立刻隐藏（不经过插值）；填充透明度与弧长向官方目标逼近，到 1 时向 0 逼近', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  assert.equal(a.progressBackgroundAlpha, 1)
  assert.equal(a.progressFillAlpha, 1, '官方初值：Drawable 默认透明度 1（完成度 0 时目标是 0，随后衰减）')
  a.step(40, IDLE)
  near(a.progressFillAlpha, 0.5, 1e-12, '完成度 0：目标 0，半衰期 40 ms')
  a.step(80, IDLE)
  near(a.progressFillAlpha, 0.25, 1e-12)

  // 完成度 0.5（在 (0,1) 内）：透明度目标 1，弧长目标 0.15 × 0.5 = 0.075；dt = 40 → 因子 0.5。
  const half: ArgonSpinnerFrameInput = { progress: 0.5, tracking: true, complete: false, wholeRotations: 0 }
  a.step(120, half)
  near(a.progressFillAlpha, 0.625, 1e-12, '0.25 + (1 − 0.25) × 0.5')
  near(a.progressFillArc, 0.0375, 1e-12, '0 + (0.075 − 0) × 0.5')
  a.step(160, half)
  near(a.progressFillAlpha, 0.8125, 1e-12)
  near(a.progressFillArc, 0.05625, 1e-12)
  assert.equal(a.progressBackgroundAlpha, 1)

  // 完成度到 1：背景当帧隐藏；填充透明度目标 0、弧长目标 0。
  const full: ArgonSpinnerFrameInput = { progress: 1, tracking: true, complete: false, wholeRotations: 0 }
  a.step(200, full)
  assert.equal(a.progressBackgroundAlpha, 0)
  near(a.progressFillAlpha, 0.40625, 1e-12, '0.8125 + (0 − 0.8125) × 0.5')
  near(a.progressFillArc, 0.028125, 1e-12, '0.05625 + (0 − 0.05625) × 0.5')
  let prevAlpha = a.progressFillAlpha
  let prevArc = a.progressFillArc
  for (let t = 216; t <= 216 + 16 * 40; t += 16) {
    a.step(t, full)
    assert.ok(a.progressFillAlpha < prevAlpha && a.progressFillArc < prevArc, `t=${t} 两者都应继续单调下降`)
    prevAlpha = a.progressFillAlpha
    prevArc = a.progressFillArc
  }
})

test('进度弧：完成度 0 时填充透明度的目标是 0（要 > 0 且 < 1 才是 1）', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  a.step(40, IDLE)
  a.step(80, { progress: 0.25, tracking: true, complete: false, wholeRotations: 0 })
  near(a.progressFillAlpha, 0.75, 1e-12, '0.5 + (1 − 0.5) × 0.5')
  near(a.progressFillArc, 0.01875, 1e-12, '目标 0.15 × 0.25 = 0.0375，走一半')
  a.step(120, { progress: 0, tracking: true, complete: false, wholeRotations: 0 })
  near(a.progressFillAlpha, 0.375, 1e-12, '目标回到 0：0.75 + (0 − 0.75) × 0.5')
  near(a.progressFillArc, 0.009375, 1e-12)
})

test('填充圆与中心环：追踪与否在 0.2 / 0.4、80 / 40 之间按 Damp(0.985, |帧时间|) 过渡', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  near(a.fillAlpha, 0.2)
  near(a.centreSize, 80)

  // 追踪 100 ms：插值 1 − 0.985^100 = 0.7793910895306128。
  const tracking: ArgonSpinnerFrameInput = { progress: 0, tracking: true, complete: false, wholeRotations: 0 }
  a.step(100, tracking)
  near(a.fillAlpha, 0.35587821790612256, 1e-12, '0.2 + (0.4 − 0.2) × 0.77939…')
  near(a.centreSize, 48.824356418775494, 1e-9, '80 + (40 − 80) × 0.77939…')
  a.step(200, tracking)
  near(a.fillAlpha, 0.39026634172430197, 1e-12)
  near(a.centreSize, 41.94673165513961, 1e-9)

  // 松开 100 ms：从 0.77939… 向 0：0.77939 × 0.220608… = 0.17194061909089708。
  const b = new ArgonSpinnerAnimator()
  b.reset(0)
  b.step(0, IDLE)
  b.step(100, tracking)
  b.step(200, IDLE)
  near(b.fillAlpha, 0.23438812381817942, 1e-12)
  near(b.centreSize, 73.12237523636412, 1e-9)
})

test('填充圆缩放：目标 0.1 + 0.88 × 完成度，每帧 Lerp(当前, 目标, clamp(帧时间 / 100, 0, 1))；初值 1', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  near(a.fillScale, 1, 1e-12, '第一帧帧时间 0：停在初值 1（官方 CircularContainer 默认缩放）')
  // 完成度 0.5 → 目标 0.1 + 0.88 × 0.5 = 0.54。dt = 50 → 因子 0.5：1 + (0.54 − 1) × 0.5 = 0.77。
  const half: ArgonSpinnerFrameInput = { progress: 0.5, tracking: false, complete: false, wholeRotations: 0 }
  a.step(50, half)
  near(a.fillScale, 0.77, 1e-12)
  // dt = 100 → 因子 1（夹在 100 ms 内）：直接到目标。
  a.step(150, half)
  near(a.fillScale, 0.54, 1e-12)
  // 完成度 1 → 0.98；dt = 300 夹成 1。
  a.step(450, { progress: 1, tracking: false, complete: false, wholeRotations: 0 })
  near(a.fillScale, 0.98, 1e-12)
})

test('完成之后：不再跟踪追踪态；每多转满一整圈填充圆闪一次 0.6 → 0.4（60 ms OutExpo，再 250 ms OutQuint）', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  // 先追踪 2000 ms 把追踪插值推到 ≈ 1，再完成。
  const tracking: ArgonSpinnerFrameInput = { progress: 0.9, tracking: true, complete: false, wholeRotations: 0 }
  a.step(2000, tracking)
  const base = a.fillAlpha
  const sizeBefore = a.centreSize
  assert.ok(base > 0.3999 && base < 0.4001, `追踪满格时透明度约 0.4，实际 ${base}`)

  // 完成的第一帧：官方 wholeRotationCount 初值 0，转了 3 整圈 ≠ 0 → 闪一次，从当前值起。
  const done: ArgonSpinnerFrameInput = { progress: 1, tracking: false, complete: true, wholeRotations: 3 }
  a.step(3000, done)
  near(a.fillAlpha, base, 1e-12, '闪的起点：当帧仍是起点值')
  // 之后追踪态不再起作用（tracking: false 也不让透明度回落到 0.2）。
  // 起点 0.4：t = 30 ms → 0.4 + (0.6 − 0.4) × OutExpo(0.5)；官方 OutExpo(t) = 1 − 2^(−10t) + 2^−10 × t（DefaultEasingFunction.cs:104-105），
  // t = 0.5 → 1 − 0.03125 + 0.00048828125 = 0.96923828125 → 0.59384765625。
  a.step(3030, done)
  near(a.fillAlpha, base + (0.6 - base) * 0.96923828125, 1e-12)
  // 60 ms 处到 0.6。
  a.step(3060, done)
  near(a.fillAlpha, 0.6, 1e-12)
  // 60 + 125 = 185 ms：0.6 − 0.2 × OutQuint(0.5)；OutQuint(0.5) = 1 − 0.5^5 = 0.96875 → 0.40625。
  a.step(3185, done)
  near(a.fillAlpha, 0.40625, 1e-12)
  // 310 ms 及以后：0.4。
  a.step(3310, done)
  near(a.fillAlpha, 0.4, 1e-12)
  a.step(5000, done)
  near(a.fillAlpha, 0.4, 1e-12)
  near(a.centreSize, sizeBefore, 1e-9, '中心环尺寸也停在完成前的值')

  // 再多转满一圈（3 → 4）：从 0.4 再闪。
  a.step(5100, { ...done, wholeRotations: 4 })
  near(a.fillAlpha, 0.4, 1e-12)
  a.step(5160, { ...done, wholeRotations: 4 })
  near(a.fillAlpha, 0.6, 1e-12)
  a.step(5470, { ...done, wholeRotations: 4 })
  near(a.fillAlpha, 0.4, 1e-12)
})

test('完成之后整圈数不变就不闪', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  const done: ArgonSpinnerFrameInput = { progress: 1, tracking: false, complete: true, wholeRotations: 0 }
  a.step(100, done)
  a.step(200, done)
  assert.ok(a.fillAlpha < 0.21, `整圈数 0 == 初值 0：不闪，透明度停在空闲值附近，实际 ${a.fillAlpha}`)
})

test('回到未完成（回退）：闪的状态清掉，透明度重新由追踪插值决定', () => {
  const a = new ArgonSpinnerAnimator()
  a.reset(0)
  a.step(0, IDLE)
  a.step(1000, { progress: 1, tracking: false, complete: true, wholeRotations: 2 })
  a.step(1060, { progress: 1, tracking: false, complete: true, wholeRotations: 2 })
  near(a.fillAlpha, 0.6, 1e-12)
  a.step(1100, IDLE)
  assert.ok(a.fillAlpha < 0.41, `回退后不再保持闪的 0.6，实际 ${a.fillAlpha}`)
})

// ---------------------------------------------------------------------------------------------
// 盘与中心环的缩放、刻度旋转（时间线）
// 例：StartTime 10000，TimePreempt 800，时长 2000（EndTime 12000）。出现 t0 = 9200。
// ---------------------------------------------------------------------------------------------

const TL = { startMs: 10000, endMs: 12000, preemptMs: 800 }

test('盘与中心环的出现：t0 + P/2 前为 0；P/4 内 OutQuint 到 0.2 / 0.3；到转盘开始时刻再 P/2 内 OutQuint 到 1 / 0.8', () => {
  assert.equal(argonDiscScaleAt(9200, TL, 'idle'), 0)
  assert.equal(argonDiscScaleAt(9599, TL, 'idle'), 0)
  assert.equal(argonCentreScaleAt(9599, TL), 0)
  // 第一段 [9600, 9800]：OutQuint(0.5) = 1 − 0.5^5 = 0.96875 → 9700 处 0.2 × 0.96875 = 0.19375；中心环 0.3 × 0.96875 = 0.290625。
  near(argonDiscScaleAt(9700, TL, 'idle'), 0.19375, 1e-12)
  near(argonCentreScaleAt(9700, TL), 0.290625, 1e-12)
  // 第一段结束到第二段开始之间保持 0.2 / 0.3（9800–10000）。
  near(argonDiscScaleAt(9800, TL, 'idle'), 0.2, 1e-12)
  near(argonDiscScaleAt(9999, TL, 'idle'), 0.2, 1e-12)
  near(argonCentreScaleAt(9900, TL), 0.3, 1e-12)
  // 第二段 [10000, 10400]：10200 处 OutQuint(0.5) = 0.96875 → 盘 0.2 + 0.8 × 0.96875 = 0.975；中心环 0.3 + 0.5 × 0.96875 = 0.784375。
  near(argonDiscScaleAt(10200, TL, 'idle'), 0.975, 1e-12)
  near(argonCentreScaleAt(10200, TL), 0.784375, 1e-12)
  near(argonDiscScaleAt(10400, TL, 'idle'), 1, 1e-12)
  near(argonCentreScaleAt(10400, TL), 0.8, 1e-12)
  near(argonDiscScaleAt(11000, TL, 'idle'), 1, 1e-12)
})

test('盘的结束：Hit 时 320 ms Out 放大到 1.2；Miss 时 320 ms In 缩到 0.8；起点是结束时刻的当前值（1）', () => {
  // Hit：160 ms 处 Out(0.5) = 0.5 × 1.5 = 0.75 → 1 + 0.2 × 0.75 = 1.15。
  near(argonDiscScaleAt(12000, TL, 'hit'), 1, 1e-12)
  near(argonDiscScaleAt(12160, TL, 'hit'), 1.15, 1e-12)
  near(argonDiscScaleAt(12320, TL, 'hit'), 1.2, 1e-12)
  near(argonDiscScaleAt(13000, TL, 'hit'), 1.2, 1e-12)
  // Miss：160 ms 处 In(0.5) = 0.25 → 1 − 0.2 × 0.25 = 0.95。
  near(argonDiscScaleAt(12000, TL, 'miss'), 1, 1e-12)
  near(argonDiscScaleAt(12160, TL, 'miss'), 0.95, 1e-12)
  near(argonDiscScaleAt(12320, TL, 'miss'), 0.8, 1e-12)
  // 判定之前（idle）一直是 1。
  near(argonDiscScaleAt(12160, TL, 'idle'), 1, 1e-12)
})

test('刻度环境旋转：StartTime − 400 起、历时 2800 ms 线性转到 25°（25 × 2000 / 2000）', () => {
  // 例：持续 2000 ms、TimePreempt 800 ms。
  assert.equal(argonTicksRotationDeg(9600, TL, 'idle'), 0, 'StartTime − 400 之前恒为 0')
  assert.equal(argonTicksRotationDeg(9000, TL, 'idle'), 0)
  near(argonTicksRotationDeg(10000, TL, 'idle'), 25 * (400 / 2800), 1e-9, 'StartTime：25 × 400 / 2800 ≈ 3.5714')
  near(argonTicksRotationDeg(10000, TL, 'idle'), 3.5714285714285716, 1e-9)
  near(argonTicksRotationDeg(11000, TL, 'idle'), 12.5, 1e-9, 'StartTime + 1000：25 × 1400 / 2800')
  near(argonTicksRotationDeg(12000, TL, 'idle'), 21.428571428571427, 1e-9, 'StartTime + 2000：25 × 2400 / 2800')
  near(argonTicksRotationDeg(12400, TL, 'idle'), 25, 1e-9, 'StartTime + 2400 到头')
  near(argonTicksRotationDeg(20000, TL, 'idle'), 25, 1e-9)
})

test('刻度旋转的总量按持续时间缩放：25 × 持续时间 / 2000', () => {
  const t = { startMs: 0, endMs: 4000, preemptMs: 600 }
  // 总量 25 × 4000 / 2000 = 50°；转动从 −600 + 300 = −300 起，历时 P + D = 4600，到 4300 为止；半程在 2000。
  near(argonTicksRotationDeg(2000, t, 'idle'), 25, 1e-9)
  near(argonTicksRotationDeg(4300, t, 'idle'), 50, 1e-9)
})

test('Hit 时刻度从结束时刻的角度起再转 180°（320 ms 线性），并取代继续的环境旋转；Miss 不额外转', () => {
  const atEnd = 21.428571428571427
  near(argonTicksRotationDeg(12000, TL, 'hit'), atEnd, 1e-9)
  near(argonTicksRotationDeg(12160, TL, 'hit'), atEnd + 90, 1e-9, '线性：160 / 320 × 180')
  near(argonTicksRotationDeg(12320, TL, 'hit'), atEnd + 180, 1e-9)
  near(argonTicksRotationDeg(14000, TL, 'hit'), atEnd + 180, 1e-9, '环境旋转的剩余部分被取代，不再增长')
  // Miss：环境旋转照旧走完到 25°。
  near(argonTicksRotationDeg(12400, TL, 'miss'), 25, 1e-9)
})

// ---------------------------------------------------------------------------------------------
// bonus 读数（ArgonSpinner.cs:84-110）
// ---------------------------------------------------------------------------------------------

test('bonus 分：每个加成 tick 的基础分（50）× clamp(整圈数 − 加成起算圈数, 0, 最大加成圈数)；加成起算 = 需要圈数 + 2', () => {
  // 需要 4 圈 → 加成起算 6；最大加成 3 圈 → 最大 bonus 分 150。
  assert.deepEqual(argonBonusScore(5, 4, 3), { score: 0, max: 150 })
  assert.deepEqual(argonBonusScore(6, 4, 3), { score: 0, max: 150 })
  assert.deepEqual(argonBonusScore(7, 4, 3), { score: 50, max: 150 })
  assert.deepEqual(argonBonusScore(8, 4, 3), { score: 100, max: 150 })
  assert.deepEqual(argonBonusScore(9, 4, 3), { score: 150, max: 150 })
  assert.deepEqual(argonBonusScore(30, 4, 3), { score: 150, max: 150 }, '超过最大加成圈数夹住')
})

test('bonus 读数：bonus 分 ≤ 0 时什么都不更新（保持不可见）', () => {
  const r = argonBonusCounterAt(10500, { changeMs: 10000, bonusScore: 0, maxBonusScore: 150 })
  assert.equal(r.alpha, 0)
  assert.equal(r.text, '')
  assert.equal(argonBonusCounterAt(9000, { changeMs: 10000, bonusScore: 50, maxBonusScore: 150 }).alpha, 0, '变化之前也不可见')
  assert.equal(argonBonusCounterAt(9000, { changeMs: null, bonusScore: 50, maxBonusScore: 150 }).alpha, 0)
})

test('bonus 读数：非满额显示整数分，缩放 1.5 → 1（1000 ms OutQuint），1500 ms 从全不透明线性淡出', () => {
  const o = { changeMs: 10000, bonusScore: 100, maxBonusScore: 150 }
  const r0 = argonBonusCounterAt(10000, o)
  assert.equal(r0.text, '100')
  near(r0.scale, 1.5, 1e-12)
  near(r0.alpha, 1, 1e-12)
  // 500 ms：OutQuint(0.5) = 0.96875 → 1.5 − 0.5 × 0.96875 = 1.015625；alpha = 1 − 500 / 1500 = 2/3。
  const r1 = argonBonusCounterAt(10500, o)
  near(r1.scale, 1.015625, 1e-12)
  near(r1.alpha, 2 / 3, 1e-12)
  const r2 = argonBonusCounterAt(11500, o)
  near(r2.scale, 1, 1e-12)
  near(r2.alpha, 0, 1e-12)
  assert.equal(r1.colour, 0xffffff, '非满额不闪色')
})

test('bonus 读数：满额显示 MAX，缩放 1.5 → 2.8（1000 ms OutQuint），500 ms 线性淡出，文字自 FC618F 400 ms 闪回白色', () => {
  const o = { changeMs: 10000, bonusScore: 150, maxBonusScore: 150 }
  const r0 = argonBonusCounterAt(10000, o)
  assert.equal(r0.text, 'MAX')
  near(r0.scale, 1.5, 1e-12)
  near(r0.alpha, 1, 1e-12)
  assert.equal(r0.colour, 0xfc618f, '起点颜色 FC618F')
  // 500 ms：1.5 + 1.3 × 0.96875 = 2.759375；alpha 0。
  const r1 = argonBonusCounterAt(10250, o)
  near(r1.alpha, 0.5, 1e-12)
  near(r1.scale, 1.5 + 1.3 * (1 - Math.pow(0.75, 5)), 1e-12)
  const r2 = argonBonusCounterAt(10500, o)
  near(r2.alpha, 0, 1e-12)
  near(r2.scale, 2.759375, 1e-12)
  assert.equal(argonBonusCounterAt(10400, o).colour, 0xffffff, '400 ms 闪完回到白色')
  assert.equal(argonBonusCounterAt(10200, o).colour, 0xfec5d1, '200 ms：线性 RGB 里 FC618F 与白色的中点（framework 的 Colour4 过渡）')
})

test('bonus 读数：连续两次整圈变化，以最近一次的时刻为起点（前一次的动画被整体取代）', () => {
  const second = argonBonusCounterAt(10900, { changeMs: 10800, bonusScore: 100, maxBonusScore: 150 })
  near(second.scale, 1.5 - 0.5 * (1 - Math.pow(1 - 0.1, 5)), 1e-12, '100 ms：OutQuint(0.1) = 1 − 0.9^5')
  near(second.alpha, 1 - 100 / 1500, 1e-12)
})
