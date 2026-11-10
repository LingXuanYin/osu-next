// 43u：`rollingNumber.ts` 的单测。官方 `RollingCounter`：数值变化时 `RollingDuration`（这里 250 ms）内按 `RollingEasing`（默认 OutQuint）滚到新值。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROLLING_DURATION_MS, rollingValueAt } from './rollingNumber.ts'

test('rollingValueAt：起点 = from，终点 = to，之后恒为 to', () => {
  assert.equal(ROLLING_DURATION_MS, 250)
  assert.equal(rollingValueAt(100, 200, 0), 100)
  assert.equal(rollingValueAt(100, 200, 250), 200)
  assert.equal(rollingValueAt(100, 200, 1000), 200)
})

test('rollingValueAt：OutQuint——125 ms（一半）时已走完 96.875%', () => {
  assert.ok(Math.abs(rollingValueAt(0, 100, 125) - 96.875) < 1e-9)
  // 往下滚同理
  assert.ok(Math.abs(rollingValueAt(200, 100, 125) - (200 - 96.875)) < 1e-9)
})

test('rollingValueAt：from = to ⇒ 恒不动', () => {
  assert.equal(rollingValueAt(42, 42, 100), 42)
})
