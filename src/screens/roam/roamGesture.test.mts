// #159：漫游台手势的判定（`roamGesture.ts`）。期望值都是手写的位移与时长，不经产品常数推算。
import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyRoamGesture } from './roamGesture.ts'

const g = (dx: number, dy: number, durationMs = 200) => classifyRoamGesture({ dx, dy, durationMs })

test('上滑、左滑是下一首；下滑、右滑是上一首', () => {
  assert.equal(g(0, -120), 'next')
  assert.equal(g(-120, 0), 'next')
  assert.equal(g(0, 120), 'previous')
  assert.equal(g(120, 0), 'previous')
  // 带一点副轴偏移（不超过主轴的 1/1.5）照样算
  assert.equal(g(30, -60), 'next')
  assert.equal(g(-60, 30), 'next')
})

test('位移阈值 48 px：47 不算，48 算', () => {
  assert.equal(g(0, -47), 'none')
  assert.equal(g(0, -48), 'next')
  assert.equal(g(47, 0), 'none')
  assert.equal(g(48, 0), 'previous')
})

test('斜划（主轴不到副轴的 1.5 倍）不算', () => {
  assert.equal(g(80, -80), 'none')
  assert.equal(g(-70, 100), 'none')
  assert.equal(g(-66, 100), 'previous') // 100 ≥ 1.5 × 66
})

test('点按：位移 ≤ 10 px 且 ≤ 400 ms；更久是长按，不开局', () => {
  assert.equal(g(0, 0, 80), 'tap')
  assert.equal(g(6, -8, 400), 'tap') // 位移恰好 10
  assert.equal(g(6, -8, 401), 'none')
  assert.equal(g(8, -8, 100), 'none') // 位移 11.3：既不是点按也不够滑动
})

test('滑动超过 1000 ms 不算；恰好 1000 ms 算', () => {
  assert.equal(g(0, -200, 1000), 'next')
  assert.equal(g(0, -200, 1001), 'none')
})

test('坏输入（NaN、无穷、负时长）一律 none', () => {
  assert.equal(g(Number.NaN, -100), 'none')
  assert.equal(g(0, Number.POSITIVE_INFINITY), 'none')
  assert.equal(g(0, -100, -1), 'none')
})
