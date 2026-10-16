// 36c 2a：dim / 模糊过渡数值模型的单测。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EASING_OUT_QUINT, Tween, dimToTint } from './dimTransition.ts'
import { applyEasing } from '../../storyboard/easing.ts'

test('EASING_OUT_QUINT 指向 easing.ts 里的 OutQuint（序号 13：1-(1-t)^5）', () => {
  // 独立推导：OutQuint(0.5) = 1 - 0.5^5 = 0.96875；OutQuint(0.2) = 1 - 0.8^5 = 0.67232。
  assert.ok(Math.abs(applyEasing(EASING_OUT_QUINT, 0.5) - 0.96875) < 1e-12)
  assert.ok(Math.abs(applyEasing(EASING_OUT_QUINT, 0.2) - 0.67232) < 1e-12)
})

test('Tween：初值、snap、到位后恰好等于目标（可直接比相等）', () => {
  const t = new Tween(3)
  assert.equal(t.valueAt(0), 3)
  assert.equal(t.target, 3)
  t.snap(7)
  assert.equal(t.valueAt(123), 7)
  assert.equal(t.target, 7)
  t.retarget(10, 1000, 800)
  assert.equal(t.valueAt(1800), 10)
  assert.equal(t.valueAt(9999), 10)
})

test('Tween：OutQuint 过渡的中间值（t=0.5 → 起点 + 0.96875 × 差）', () => {
  const t = new Tween(0)
  t.retarget(15, 1000, 800)
  assert.equal(t.valueAt(1000), 0)
  assert.ok(Math.abs(t.valueAt(1400) - 15 * 0.96875) < 1e-9)
  assert.ok(Math.abs(t.valueAt(1160) - 15 * 0.67232) < 1e-9)
})

test('Tween：新过渡从当前值起步（不是从上一个目标），且目标不变时不重启', () => {
  const t = new Tween(0)
  t.retarget(10, 0, 1000)
  const mid = t.valueAt(500)
  assert.ok(mid > 9 && mid < 10)
  t.retarget(0, 500, 1000)
  assert.equal(t.valueAt(500), mid)
  assert.ok(t.valueAt(900) < mid)
  // 目标没变：不重启（官方只在绑定值变化时才发起过渡）。
  const before = t.valueAt(900)
  t.retarget(0, 900, 1000)
  assert.equal(t.valueAt(900), before)
  assert.equal(t.valueAt(1500), 0)
})

test('Tween：时长 ≤ 0 等价于立即到位；倒流的时间不越界', () => {
  const t = new Tween(1)
  t.retarget(5, 100, 0)
  assert.equal(t.valueAt(100), 5)
  const u = new Tween(1)
  u.retarget(5, 1000, 800)
  assert.equal(u.valueAt(500), 1)
})

test('Tween.isRunning：过渡期内为真，到位后与零时长为假', () => {
  const t = new Tween(0)
  assert.equal(t.isRunning(0), false)
  t.retarget(1, 100, 800)
  assert.equal(t.isRunning(100), true)
  assert.equal(t.isRunning(899), true)
  assert.equal(t.isRunning(900), false)
  const z = new Tween(0)
  z.retarget(1, 0, 0)
  assert.equal(z.isRunning(0), false)
  assert.equal(z.isRunning(-1), false, '零时长在任何时刻都不算在过渡中')
  assert.equal(new Tween(0).isRunning(-5), false)
})

test('Tween.snap 立即结束进行中的过渡（同一目标的 snap 也一样）', () => {
  const t = new Tween(0)
  t.retarget(0.7, 0, 800)
  assert.equal(t.isRunning(100), true)
  t.snap(0.7)
  assert.equal(t.isRunning(100), false)
  assert.equal(t.valueAt(100), 0.7)
  const u = new Tween(0)
  u.retarget(1, 0, 800)
  u.snap(0.25)
  assert.equal(u.valueAt(50), 0.25)
  assert.equal(u.isRunning(50), false)
})

test('dimToTint：灰阶 = 1 - dim，8 位量化；越界与 NaN 被夹住', () => {
  assert.equal(dimToTint(0), 0xffffff)
  assert.equal(dimToTint(1), 0x000000)
  // 默认 dim 0.7 → 0.3 × 255 = 76.5 → 77 = 0x4d。
  assert.equal(dimToTint(0.7), 0x4d4d4d)
  assert.equal(dimToTint(0.5), 0x808080)
  assert.equal(dimToTint(-2), 0xffffff)
  assert.equal(dimToTint(5), 0x000000)
  assert.equal(dimToTint(Number.NaN), 0xffffff)
})
