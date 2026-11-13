// 51 R3 T1-3：`mathUtils.ts` 里的 `clamp01`（界面动画的进度、透明度共用的一份）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clamp01 } from './mathUtils.ts'

test('clamp01：区间内原样返回，两侧夹到 0 与 1', () => {
  assert.equal(clamp01(0.25), 0.25)
  assert.equal(clamp01(0), 0)
  assert.equal(clamp01(1), 1)
  assert.equal(clamp01(-3), 0)
  assert.equal(clamp01(7), 1)
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 1)
  assert.equal(clamp01(Number.NEGATIVE_INFINITY), 0)
})

test('clamp01：NaN 当 0（elapsed / duration 在 0 / 0 时不把 NaN 带进样式）', () => {
  assert.equal(clamp01(Number.NaN), 0)
})
