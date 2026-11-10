// 39e 段 3：catch 接盘区连击数的变换时序（src/modes/catch/legacyCatchComboCounter.ts）。纯模型，不碰 Pixi。
//
// 期望值是照官方源码手算的字面数字，出处（pinned-b11b274d）：
//   - LegacyCatchComboCounter.cs:51-86（UpdateCombo 的全部变换：根 alpha、计数器缩放、爆开副本的缩放 / alpha / 数值）；
//   - RollingCounter.cs:90-105（SetCountWithoutRolling / StopRolling）、LegacyRollingCounter.cs:25-28（滚动时长 |Δ|×75）；
//   - osu-framework TargetGroupingTransformTracker.cs（后加的变换挤掉同成员的后续变换；新变换首次生效时终止同成员更早的变换，
//     被终止的序列不触发 OnComplete）、Interpolation.cs:314（int 插值取 Math.Round）、DefaultEasingFunction（Out = OutQuad: t(2-t)）。
// 时间单位毫秒；每个断言前先 update(t)。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LegacyCatchComboCounterModel } from './legacyCatchComboCounter.ts'

const near = (actual: number, expected: number, message?: string): void =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} 期望 ${expected}，实际 ${actual}`)

function at(model: LegacyCatchComboCounterModel, t: number): LegacyCatchComboCounterModel {
  model.update(t)
  return model
}

test('初始：根 alpha 0（Alpha = 0f），计数 0，爆开副本 alpha 0.65 / 缩放 1.5 / 白色', () => {
  const m = at(new LegacyCatchComboCounterModel(), 0)
  assert.equal(m.rootAlpha, 0)
  assert.equal(m.counterCount, 0)
  assert.equal(m.counterScale, 1)
  assert.equal(m.explosionAlpha, 0.65)
  assert.equal(m.explosionScale, 1.5)
  assert.equal(m.explosionColour, null)
})

test('连击涨到 5（t0 = 1000）：根 alpha 立刻 1；计数器缩放 1.5 → 0.8（250ms OutQuad）；数字在 +250ms 才换成 5', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, 0xff0000)
  at(m, 1000)
  assert.equal(m.rootAlpha, 1)
  near(m.counterScale, 1.5, 't0')
  assert.equal(m.counterCount, 0, 't0：计数器仍是旧值')
  at(m, 1125) // 进度 0.5 → OutQuad 0.75：1.5 + 0.75 × (0.8 - 1.5) = 0.975
  near(m.counterScale, 0.975, '+125')
  assert.equal(m.counterCount, 0, '+125：计数器仍是旧值')
  at(m, 1249)
  assert.equal(m.counterCount, 0, '+249')
  at(m, 1250)
  assert.equal(m.counterCount, 5, '+250：OnComplete 里 SetCountWithoutRolling(5)')
})

test('+250ms 之后的弹跳：缩放 1（立即）→ 1.1（60ms 线性）→ 1（30ms 线性）', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  near(at(m, 1250).counterScale, 1, '+250')
  near(at(m, 1280).counterScale, 1.05, '+280')
  near(at(m, 1310).counterScale, 1.1, '+310')
  near(at(m, 1325).counterScale, 1.05, '+325')
  near(at(m, 1340).counterScale, 1, '+340')
  near(at(m, 5000).counterScale, 1, '之后保持 1')
})

test('爆开副本：数值立刻 5、颜色 = 打到的物件颜色；缩放 1.5 → 1.9（400ms OutQuad）；alpha 1 → 0（400ms 线性）', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, 0x336699)
  at(m, 1000)
  assert.equal(m.explosionCount, 5)
  assert.equal(m.explosionColour, 0x336699)
  near(m.explosionScale, 1.5, 't0')
  near(m.explosionAlpha, 1, 't0')
  at(m, 1125) // 进度 0.3125：OutQuad = 0.3125 × 1.6875 = 0.52734375；缩放 1.5 + 0.52734375 × 0.4
  near(m.explosionScale, 1.5 + 0.52734375 * 0.4, '+125')
  near(m.explosionAlpha, 0.6875, '+125')
  at(m, 1400)
  near(m.explosionScale, 1.9, '+400')
  near(m.explosionAlpha, 0, '+400')
  near(at(m, 9000).explosionAlpha, 0, '之后保持 0')
})

test('没有物件颜色（null）时爆开副本是白色', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, 0x336699)
  m.updateCombo(1100, 6, null)
  assert.equal(m.explosionColour, null)
})

test('根 alpha：保持 1 满 1000ms，再线性淡出 300ms', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  assert.equal(at(m, 1999).rootAlpha, 1)
  near(at(m, 2000).rootAlpha, 1, '+1000')
  near(at(m, 2150).rootAlpha, 0.5, '+1150')
  near(at(m, 2300).rootAlpha, 0, '+1300')
  near(at(m, 9000).rootAlpha, 0, '之后保持 0')
})

test('连击值没变就什么都不做（lastDisplayedCombo 守卫）', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.updateCombo(1100, 5, null)
  near(at(m, 1100).counterScale, 1.5 - 0.64 * 0.7, '第二次调用没有重启缩放：进度 0.4 → OutQuad 0.64')
})

test('连续 +1（间隔 100ms）：后一次调用先把计数器定成上一次的值，缩放重新从 1.5 起，被取代的 OnComplete 不再触发', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.updateCombo(1100, 6, null)
  at(m, 1100)
  assert.equal(m.counterCount, 5, 't1：SetCountWithoutRolling(5)')
  near(m.counterScale, 1.5, 't1 缩放重启')
  m.updateCombo(1200, 7, null)
  assert.equal(at(m, 1200).counterCount, 6, 't2：SetCountWithoutRolling(6)')
  // 第一次调用的 OnComplete（1250 → 5）与第二次的（1350 → 6）都已被后来的调用终止；只剩第三次的（1450 → 7）
  assert.equal(at(m, 1250).counterCount, 6, '1250')
  assert.equal(at(m, 1350).counterCount, 6, '1350')
  assert.equal(at(m, 1449).counterCount, 6, '1449')
  assert.equal(at(m, 1450).counterCount, 7, '1450')
})

test('连续调用时前一次还没开始的弹跳（+250 起）被后一次挤掉：缩放不会在 +250 突然变 1', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.updateCombo(1100, 6, null)
  // 第二次调用的缩放：1100 起 1.5 → 0.8（250ms）；到 1250 时进度 0.6：OutQuad = 0.84，缩放 1.5 - 0.84 × 0.7 = 0.912；若第一次的「1250 变 1」没被挤掉，这里会是 1
  near(at(m, 1250).counterScale, 1.5 - 0.84 * 0.7, '1250')
})

test('连击断了（combo → 0）：根 alpha 从当前值 400ms OutQuad 淡到 0；计数器从当前值按 |Δ|×75ms OutQuad 滚到 0', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  at(m, 1500)
  m.updateCombo(1500, 0, null)
  at(m, 1500)
  assert.equal(m.rootAlpha, 1)
  assert.equal(m.counterCount, 5)
  // 计数器滚动 375ms（5 × 75）：到 +187.5 进度 0.5，OutQuad(0.5) = 0.75，5 + 0.75 × (0 - 5) = 1.25 → Math.Round → 1
  at(m, 1687.5)
  assert.equal(m.counterCount, 1, '1687.5')
  // 根淡出 400ms：到 +200 进度 0.5 → alpha 1 - 0.75 = 0.25
  at(m, 1700)
  near(m.rootAlpha, 0.25, '+200')
  at(m, 1875)
  assert.equal(m.counterCount, 0, '滚动结束')
  at(m, 1900)
  near(m.rootAlpha, 0, '+400')
})

test('官方行为：断连击时前一次涨连击留下的 OnComplete 仍会在 +250 把计数器改回旧值（不是本仓的偏离，是 UpdateCombo 的实际行为）', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.updateCombo(1100, 0, null)
  at(m, 1100)
  assert.equal(m.counterCount, 5, '1100：先 SetCountWithoutRolling(5)，再开始 5 → 0 的滚动（375ms）')
  at(m, 1200) // 进度 100/375 = 0.26667：OutQuad = 0.26667 × 1.73333 = 0.46222 → 5 - 2.3111 = 2.6889 → 3
  assert.equal(m.counterCount, 3, '1200：滚动中')
  at(m, 1250) // 第一次调用的缩放变换没被取代（断连击不加缩放变换），完成时 SetCountWithoutRolling(5)
  assert.equal(m.counterCount, 5, '1250：OnComplete 把计数器改回 5')
  near(at(m, 1500).rootAlpha, 0, '根仍然在 1100 + 400 淡出')
})

test('回溯（IsRewinding）：计数器定到上一个值、记下新值，根立刻隐藏，不加任何变换', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  at(m, 1100)
  m.updateCombo(1100, 3, null, true)
  at(m, 1100)
  assert.equal(m.rootAlpha, 0)
  assert.equal(m.counterCount, 5, 'SetCountWithoutRolling(lastDisplayedCombo = 5)')
  // 同值守卫用的是新记下的 3：再来一次 3 什么都不做
  m.updateCombo(1200, 3, null)
  at(m, 1200)
  assert.equal(m.rootAlpha, 0)
})

test('回溯之后正向涨连击：根重新 FadeInFromZero', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.updateCombo(1100, 3, null, true)
  m.updateCombo(1300, 4, 0xffffff)
  assert.equal(at(m, 1300).rootAlpha, 1)
})

test('重置（跳转后同步连击）：计数器定到该值、根隐藏、变换清空', () => {
  const m = new LegacyCatchComboCounterModel()
  m.updateCombo(1000, 5, null)
  m.reset(7)
  at(m, 1100)
  assert.equal(m.rootAlpha, 0)
  assert.equal(m.counterCount, 7)
  assert.equal(m.explosionCount, 7)
  near(m.counterScale, 1, '缩放回到初始')
  // 之后再涨：守卫比较的是 7
  m.updateCombo(2000, 7, null)
  assert.equal(at(m, 2000).rootAlpha, 0, '同值不触发')
  m.updateCombo(2100, 8, null)
  assert.equal(at(m, 2100).rootAlpha, 1)
})

// HUD 跟随：CatchComboDisplay.cs:40-44 `showCombo.BindValueChanged(s => this.FadeTo(s.NewValue ? 1 : 0, HUDOverlay.FADE_DURATION, HUDOverlay.FADE_EASING), true)`；
// HUDOverlay.FADE_DURATION = 300、FADE_EASING = OutQuint（(t - 1) 的五次方 + 1）。

test('HUD 隐藏：300ms OutQuint 从 1 淡到 0（进度 0.5 → 1 - 0.96875 = 0.03125）', () => {
  const m = new LegacyCatchComboCounterModel()
  assert.equal(at(m, 0).hudAlpha, 1)
  m.setHudVisible(1000, false)
  near(at(m, 1000).hudAlpha, 1, '起点')
  near(at(m, 1100).hudAlpha, Math.pow(1 - 1 / 3, 5), '+100：(2/3)^5')
  near(at(m, 1150).hudAlpha, 0.03125, '+150')
  near(at(m, 1300).hudAlpha, 0, '+300')
  near(at(m, 9000).hudAlpha, 0, '之后保持 0')
})

test('HUD 重新显示：从当前值再 300ms OutQuint 淡回 1；中途反向从当时的值起步', () => {
  const m = new LegacyCatchComboCounterModel()
  m.setHudVisible(1000, false)
  at(m, 1150) // 0.03125
  m.setHudVisible(1150, true)
  near(at(m, 1150).hudAlpha, 0.03125, '反向起点')
  near(at(m, 1300).hudAlpha, 0.03125 + 0.96875 * 0.96875, '+150')
  near(at(m, 1450).hudAlpha, 1, '+300')
})

test('同一状态再设一次什么都不做；隐藏期间连击数照常更新，根 alpha 与 HUD 淡出相互独立', () => {
  const m = new LegacyCatchComboCounterModel()
  m.setHudVisible(1000, false)
  m.setHudVisible(1100, false)
  near(at(m, 1150).hudAlpha, 0.03125, '没有被第二次调用重启')
  m.updateCombo(1200, 5, null)
  assert.equal(at(m, 1450).counterCount, 5)
  assert.equal(m.rootAlpha, 1)
  near(m.hudAlpha, 0)
})

test('跳转重置不动 HUD 的状态', () => {
  const m = new LegacyCatchComboCounterModel()
  m.setHudVisible(1000, false)
  at(m, 1300)
  m.reset(0)
  near(at(m, 1300).hudAlpha, 0)
})
