// 342：判定线的动效曲线（`hitErrorLineCurves.ts`）。期望值照改前的 CSS 关键帧手算（线性，见模块注释）：
//   - 0 → 100 ms：宽度从 0 升到 1，透明度从 0 升到 0.6；
//   - 100 → 5100 ms：宽度从 1 降到 0，透明度从 0.6 降到 0；
//   - 快淡（寿命短于 5100 ms）：宽度恒为 1，透明度从 0.6 线性降到 0，100 ms；从 0.6 起算，不接着当前透明度。
// 逐点对照浏览器自己算的同一组关键帧在 `tests/342-hit-error-canvas.spec.ts` 的 B 里做；这里守端点、分段边界、连续性与快淡。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lineLookInto, LINE_LIFE_MS, type LineLook } from './hitErrorLineCurves.ts'

const fresh = (): LineLook => ({ scaleX: NaN, alpha: NaN })

test('淡入段：0 → 100 ms 宽度与透明度线性升到 1 与 0.6', () => {
  const start = 1000
  const end = start + LINE_LIFE_MS
  const l = fresh()
  lineLookInto(l, start + 25, start, end)
  assert.ok(Math.abs(l.scaleX - 0.25) < 1e-12)
  assert.ok(Math.abs(l.alpha - 0.15) < 1e-12)
  lineLookInto(l, start + 100, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [1, 0.6])
})

test('淡出段：100 → 5100 ms 宽度与透明度线性降到 0；中点 2600 ms 是 0.5 与 0.3', () => {
  const start = 1000
  const end = start + LINE_LIFE_MS
  const l = fresh()
  lineLookInto(l, start + 2600, start, end)
  assert.ok(Math.abs(l.scaleX - 0.5) < 1e-12)
  assert.ok(Math.abs(l.alpha - 0.3) < 1e-12)
})

test('分段边界连续：100 ms 两侧宽度与透明度不跳', () => {
  const start = 1000
  const end = start + LINE_LIFE_MS
  const before = fresh()
  const after = fresh()
  lineLookInto(before, start + 99.999, start, end)
  lineLookInto(after, start + 100.001, start, end)
  assert.ok(Math.abs(before.scaleX - after.scaleX) < 1e-4)
  assert.ok(Math.abs(before.alpha - after.alpha) < 1e-4)
})

test('寿命两端：起始之前与 5100 ms 之后都是 0；5099 ms 还有一点点', () => {
  const start = 1000
  const end = start + LINE_LIFE_MS
  const l = fresh()
  lineLookInto(l, start - 1, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, end, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [0, 0])
  lineLookInto(l, end - 1, start, end)
  assert.ok(l.scaleX > 0 && l.scaleX < 0.01, `5099 ms 时宽度 ${l.scaleX}`)
  assert.ok(l.alpha > 0 && l.alpha < 0.01, `5099 ms 时透明度 ${l.alpha}`)
})

test('快淡（endMs − startMs 短于 5100）：宽度恒为 1，从 0.6 线性降到 0，100 ms', () => {
  // `pushLine` 挤掉一条线时把它的 endMs 改成「挤掉的那一刻 + 100」，所以这里的快淡从 3000 开始。
  const start = 1000
  const quickStart = 3000
  const end = quickStart + 100
  const l = fresh()
  lineLookInto(l, quickStart, start, end)
  assert.deepEqual([l.scaleX, l.alpha], [1, 0.6])
  lineLookInto(l, quickStart + 50, start, end)
  assert.ok(Math.abs(l.alpha - 0.3) < 1e-12)
  assert.equal(l.scaleX, 1)
  lineLookInto(l, end, start, end)
  assert.equal(l.alpha, 0)
})

test('快淡从 0.6 起算，不接着当前透明度：挤掉那一刻原来的线本来该是 0.372（年龄 2000 ms）', () => {
  // 原来的 CSS 换了动画名就从头开始（`.line.quick` 只有 `line-quick`），宽度与透明度都跳回 1 与 0.6；这里照做。
  const start = 1000
  const l = fresh()
  lineLookInto(l, 3000, start, 3100)
  assert.equal(l.alpha, 0.6)
  const normal = fresh()
  lineLookInto(normal, 3000, start, start + LINE_LIFE_MS)
  assert.ok(Math.abs(normal.alpha - 0.6 * (1 - (2000 - 100) / 5000)) < 1e-12)
  assert.ok(normal.alpha < 0.6)
})
