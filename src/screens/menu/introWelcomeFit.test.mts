import assert from 'node:assert/strict'
import { test } from 'node:test'
import { welcomeFitScale, WELCOME_MAX_VIEWPORT_FRACTION } from './introWelcomeFit.ts'

// 文字最宽时的笔画宽约 571 个屏幕单位（1280x720 实测 535.6 px / 0.9375）。
const INK = 571

test('桌面与横屏：文字占屏宽不到九成，系数恒为 1', () => {
  assert.equal(welcomeFitScale(0.9375, 1280, INK), 1)
  assert.equal(welcomeFitScale(390 / 768, 844, INK), 1)
})

test('竖屏手机：缩到笔画宽等于视口宽的九成', () => {
  const unit = 844 / 1024
  const k = welcomeFitScale(unit, 390, INK)
  assert.ok(k < 1)
  assert.ok(Math.abs(unit * k * INK - WELCOME_MAX_VIEWPORT_FRACTION * 390) < 1e-9)
})

test('输入不可用时不缩放', () => {
  assert.equal(welcomeFitScale(0, 390, INK), 1)
  assert.equal(welcomeFitScale(1, 0, INK), 1)
  assert.equal(welcomeFitScale(1, 390, 0), 1)
  assert.equal(welcomeFitScale(Number.NaN, 390, INK), 1)
})
