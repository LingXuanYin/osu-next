import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHoldToConfirm, DANGEROUS_HOLD_ACTIVATION_DELAY, HOLD_FADEOUT_DELAY } from './holdToConfirm.ts'

// 补间是浮点运算，逐位相等没有意义；公式在测试里用独立写法（不调 applyEasing），断言的是曲线形状本身。
function assertClose(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}：实际 ${actual}，期望 ${expected}`)
}

test('常量照官方：按住激活 500 ms（HoldToConfirmContainer.cs:27），松开回退 200 ms（:29）', () => {
  assert.equal(DANGEROUS_HOLD_ACTIVATION_DELAY, 500)
  assert.equal(HOLD_FADEOUT_DELAY, 200)
})

test('按住 499 ms 不触发，500 ms 触发', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(500), true)
})

test('按下的进度是 Easing.Out：t 时刻为 1 - (1 - t)²，起点 0，终点正好 1', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assertClose(hold.progressAt(0), 0, '起点')
  assertClose(hold.progressAt(100), 1 - (1 - 0.2) ** 2, '20%')
  assertClose(hold.progressAt(250), 1 - (1 - 0.5) ** 2, '50%（线性会是 0.5）')
  assert.equal(hold.progressAt(500), 1)
})

test('中途松开：进度按 Easing.InSine 在 200 ms 内回到 0（即 p0 × cos(πt/2)）', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  const p0 = hold.progressAt(250)
  hold.abort(250)
  assertClose(hold.progressAt(250), p0, '松开的那一刻不跳变')
  assertClose(hold.progressAt(350), p0 * Math.cos(Math.PI / 4), '松开后 100 ms（t = 0.5，线性会是 p0 / 2）')
  assert.equal(hold.progressAt(450), 0)
  assert.equal(hold.takeFire(5000), false)
})

test('按住 499 ms 松开：不触发，之后也不触发', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(499)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(10_000), false)
})

test('松开 100 ms 后再按下：从当时的进度继续，时长按 500 × (1 − 进度) 算', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(250)
  const p1 = hold.progressAt(350)
  hold.begin(350)
  assertClose(hold.progressAt(350), p1, '按下的那一刻从 p1 接着走，不从 0 重来')
  const fireAt = 350 + DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - p1)
  assert.equal(hold.takeFire(fireAt - 1), false)
  assert.equal(hold.takeFire(fireAt + 1), true)
})

test('已经朝 1 走着时再按下：不改节奏', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.begin(100)
  assert.equal(hold.takeFire(499), false)
  assert.equal(hold.takeFire(500), true)
})

test('触发之后不再触发（AllowMultipleFires => false），重新按下也一样', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  assert.equal(hold.takeFire(500), true)
  hold.abort(600)
  hold.begin(700)
  assert.equal(hold.takeFire(1200), false)
  assert.equal(hold.progressAt(1200), 1)
})

test('进度已经到 1、还没被取走就松开：仍然触发一次', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  hold.abort(600)
  assert.equal(hold.takeFire(600), true)
  assert.equal(hold.takeFire(601), false)
})

test('从进度 0.5 起按：时长是 500 × 0.5 = 250 ms', () => {
  const hold = createHoldToConfirm()
  hold.begin(0)
  const t0 = DANGEROUS_HOLD_ACTIVATION_DELAY * (1 - Math.SQRT1_2) // Easing.Out 下进度正好到 0.5 的时刻
  hold.abort(t0)
  assertClose(hold.progressAt(t0), 0.5, '松开时在 0.5')
  hold.begin(t0)
  assert.equal(hold.takeFire(t0 + 249), false)
  assert.equal(hold.takeFire(t0 + 251), true)
})

test('空闲时不触发、进度为 0；reset 之后可以重新按住', () => {
  const hold = createHoldToConfirm()
  assert.equal(hold.takeFire(1000), false)
  assert.equal(hold.progressAt(1000), 0)
  hold.begin(0)
  assert.equal(hold.takeFire(500), true)
  hold.reset()
  assert.equal(hold.progressAt(1000), 0)
  hold.begin(1000)
  assert.equal(hold.takeFire(1499), false)
  assert.equal(hold.takeFire(1500), true)
})

test('pending：按着还没触发、或补间在走时为真；触发后补间结束、或空闲时为假', () => {
  const hold = createHoldToConfirm()
  assert.equal(hold.pending(0), false)
  hold.begin(0)
  assert.equal(hold.pending(10), true)
  assert.equal(hold.takeFire(500), true)
  assert.equal(hold.pending(600), false)
  hold.abort(600)
  assert.equal(hold.pending(700), true)
  assert.equal(hold.pending(800), false)
})
