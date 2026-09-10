import { test } from 'node:test'
import assert from 'node:assert/strict'
import { previewStartMs, PREVIEW_START_OFFSET_MS } from './songSelectPreview.ts'

test('previewStartMs: 合法的 previewTime 直接用，减去 30ms 提前量', () => {
  assert.equal(previewStartMs(60_000, 180_000), 60_000 + PREVIEW_START_OFFSET_MS)
})

test('previewStartMs: previewTime 为 -1（未设置）时退回 0.4*length', () => {
  assert.equal(previewStartMs(-1, 100_000), 0.4 * 100_000 + PREVIEW_START_OFFSET_MS)
})

test('previewStartMs: previewTime 超过曲目长度时同样退回 0.4*length', () => {
  assert.equal(previewStartMs(999_000, 100_000), 0.4 * 100_000 + PREVIEW_START_OFFSET_MS)
})

test('previewStartMs: previewTime 恰好等于 length 时视为合法（边界不触发 fallback）', () => {
  assert.equal(previewStartMs(100_000, 100_000), 100_000 + PREVIEW_START_OFFSET_MS)
})

test('previewStartMs: 结果永远不会是负数（previewTime 很小时，加上负的偏移量也不会跌破 0）', () => {
  assert.equal(previewStartMs(10, 100_000), 0)
})

test('previewStartMs: 结果永远不会超过 length', () => {
  // fallback 命中 0.4*length，长度很短时 + offset 也不会溢出（这里 offset 是负数，不会真的顶到上限，
  // 但仍然验证不越界这条不变量）。
  const length = 50
  const result = previewStartMs(-1, length)
  assert.ok(result >= 0 && result <= length)
})

test('previewStartMs: lengthMs<=0 直接返回 0（没有可播放的曲目长度）', () => {
  assert.equal(previewStartMs(1000, 0), 0)
  assert.equal(previewStartMs(1000, -5), 0)
})
